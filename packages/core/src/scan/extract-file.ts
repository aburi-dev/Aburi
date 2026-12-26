import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import type {
  Component,
  Config,
  EffectPlugin,
  FrameworkPlugin,
  LanguagePlugin,
  SourceFile,
  VocabRegistry,
} from "@aburi/types"
import type { WorkspacePackage } from "../component-manifest"
import type { RefusedDeclarationNote } from "../endpoints/declarations"
import { CoreError, REPORT_BUG } from "../errors"
import { buildComponentPlacement, buildPackagePlacement } from "./attribute"
import type { ClassifyFailure } from "./classify-calls"
import type { DiscoveredFile } from "./discover"
import { scanDropCFilter } from "./drop-c"
import { ExtractionCache, type ExtractionCacheSettings } from "./extraction-cache"
import { type ExtractionEvent, eventLogger } from "./extraction-events"
import { describeThrown, errorCode, isPluginSetFault, isVanishedFile } from "./faults"
import { ImportOrigins } from "./import-origins"
import type { CacheFact } from "./learned"
import type { ScannedPackage } from "./packages"
import {
  type EffectPluginFaults,
  type ExtractedFile,
  type FilePipelineResult,
  type ParseFailedFile,
  runFilePipeline,
  type TreeReleaseFailure,
} from "./pipeline"
import { buildLanguageRouter } from "./route"
import type { ClassifyTimeoutEvent } from "./timeout"
import { isStrict, type UndeclaredVocabOccurrence, VocabCheck } from "./vocab"

/** What extracting any file of a scan reads beside the plugins: plain data, so a thread can hold it. */
export interface ExtractionJob {
  readonly workspaceRoot: string
  readonly installedRoot?: string
  /** A file is named by its index here. */
  readonly files: readonly DiscoveredFile[]
  readonly config: Config
  readonly components: readonly Component[]
  /** Each workspace package's name, root and entry points. */
  readonly workspacePackages: readonly WorkspacePackage[]
  /** What each `package.json` the scan walked records. */
  readonly packages: readonly ScannedPackage[]
  /** Left out, every file is extracted and none is kept. */
  readonly cache?: ExtractionCacheSettings
}

export interface ExtractionPlugins {
  readonly languages: readonly LanguagePlugin[]
  readonly frameworks: readonly FrameworkPlugin[]
  readonly effects: readonly EffectPlugin[]
  readonly registry: VocabRegistry
}

export type FileOutcome =
  | { readonly kind: "unroutable" }
  | { readonly kind: "vanished"; readonly detail: string }
  | ({
      readonly kind: "threw"
      readonly message: string
      readonly code?: string
    } & EffectPluginFaults)
  /** Ends the run: a fault of the plugin set, or a file that could not be read. */
  | { readonly kind: "fatal"; readonly error: unknown }
  /** The thread extracting the file ended under it, which only a parse pool reports. */
  | { readonly kind: "crashed"; readonly detail: string }
  | {
      readonly kind: "ran"
      readonly result: FilePipelineResult
      readonly content: string
      readonly undeclaredVocab: readonly UndeclaredVocabOccurrence[]
    }

export interface FileExtraction {
  readonly fileId: number
  readonly outcome: FileOutcome
  readonly events: readonly ExtractionEvent[]
  /** The outcome is one an earlier scan kept, and its facts still hold. */
  readonly fromCache?: true
  /** The outcome is one the cache keeps, but it would not read back from an entry as the same value. */
  readonly unkept?: true
}

export interface FileExtractor {
  /** Calls that overlap run one after another, in the order they were made. */
  extract(fileId: number): Promise<FileExtraction>
  /**
   * Waits for what the extractor is still writing to the cache, and gives the warning to say
   * where the cache refused a write.
   */
  settle(): Promise<string | null>
}

// One extractor serves every file it is given, so the barrels it parses for one importer are
// parsed once for all of them.
export function createFileExtractor(job: ExtractionJob, plugins: ExtractionPlugins): FileExtractor {
  const router = buildLanguageRouter(plugins.languages)
  const place = buildComponentPlacement(job.components)
  const packageOf = buildPackagePlacement(job.packages)
  const dropCFilter = scanDropCFilter(job.config, plugins.effects)
  const strictVocab = isStrict(job.config)

  const cache =
    job.cache === undefined
      ? null
      : new ExtractionCache(job.cache, {
          config: job.config,
          components: job.components,
          workspacePackages: job.workspacePackages,
          // A file's extraction learns the dependencies it asked about (`CacheFact`).
          packages: job.packages.map(({ root, frameworks, declaresDependencies }) => ({
            root,
            frameworks,
            declaresDependencies,
          })),
          plugins: [...plugins.languages, ...plugins.frameworks, ...plugins.effects].map(
            (plugin) => plugin.manifest,
          ),
        })

  let events: ExtractionEvent[] = []
  let fromCache = false
  let unkept = false
  const record = (event: ExtractionEvent): void => {
    events.push(event)
  }
  const log = eventLogger((level, message, meta) =>
    record({ kind: "log", level, message, ...(meta === undefined ? {} : { meta }) }),
  )
  const origins = new ImportOrigins({
    workspaceRoot: job.workspaceRoot,
    respectGitignore: job.config.respectGitignore ?? true,
    configIgnore: job.config.ignore ?? [],
    ...(job.installedRoot === undefined ? {} : { installedRoot: job.installedRoot }),
    files: job.files,
    workspacePackages: job.workspacePackages,
    packages: job.packages,
    router,
    loadSource: (file) => loadSourceFile(job.workspaceRoot, file),
    record,
    ...(plugins.effects.length === 0
      ? {}
      : { declarations: { registry: plugins.registry, config: job.config } }),
    readsImportedValues: plugins.effects.some((plugin) => plugin.readsImportedValues === true),
  })

  const outcomeOf = async (file: DiscoveredFile): Promise<FileOutcome> => {
    const language = router.route(file.path)
    if (language === null) return { kind: "unroutable" }

    let sourceFile: SourceFile
    try {
      sourceFile = await loadSourceFile(job.workspaceRoot, file)
    } catch (error) {
      if (!isVanishedFile(error)) return { kind: "fatal", error }
      return { kind: "vanished", detail: describeThrown(error) }
    }

    const entry = cache?.locate(sourceFile) ?? null
    if (cache !== null && entry !== null) {
      const cached = await cache.read(entry, sourceFile)
      const asked = cached === null ? null : await origins.revalidate(cached.facts)
      const replayed =
        cached === null || asked === null || !asked.holds
          ? null
          : replayedEvents(cached.events, asked.events)
      if (cached !== null && replayed !== null) {
        await cache.keep(entry)
        origins.remember(sourceFile, cached.result.imports)
        for (const event of replayed) record(event)
        fromCache = true
        return {
          kind: "ran",
          result: cached.result,
          content: sourceFile.content,
          undeclaredVocab: cached.undeclaredVocab,
        }
      }
    }

    const released: TreeReleaseFailure[] = []
    const refused: RefusedDeclarationNote[] = []
    const timeoutEvents: ClassifyTimeoutEvent[] = []
    const classifyFailures: ClassifyFailure[] = []
    const vocab = new VocabCheck(plugins.registry, strictVocab)
    let ran: { readonly value: FilePipelineResult; readonly facts: readonly CacheFact[] }
    try {
      ran = await origins.learnWhile(() =>
        runFilePipeline({
          file: sourceFile,
          language,
          frameworks: plugins.frameworks,
          effects: plugins.effects,
          registry: plugins.registry,
          config: job.config,
          dropCFilter,
          component: place(sourceFile.path),
          nearestPackage: packageOf(sourceFile.path),
          log,
          treeReleaseFailures: released,
          timeoutEvents,
          classifyFailures,
          refusedDeclarations: refused,
          vocab,
          origins,
        }),
      )
    } catch (error) {
      if (isPluginSetFault(error)) return { kind: "fatal", error }
      const code = errorCode(error)
      return {
        kind: "threw",
        message: describeThrown(error),
        ...(code === null ? {} : { code }),
        timeoutEvents,
        classifyFailures,
      }
    } finally {
      for (const failure of released) record({ kind: "tree-release-failure", failure })
    }
    for (const { plugin, message } of refused) {
      record({ kind: "declaration-refused", plugin, message })
    }
    const { value: result, facts } = ran
    if (result.kind !== "parse-timeout") origins.remember(sourceFile, result.imports)
    const undeclaredVocab = vocab.occurrences
    if (cache !== null && entry !== null && isKept(result, events)) {
      unkept = !cache.write(entry, { facts, events: [...events], result, undeclaredVocab })
    }
    return { kind: "ran", result, content: sourceFile.content, undeclaredVocab }
  }

  const run = async (fileId: number): Promise<FileExtraction> => {
    const file = job.files[fileId]
    if (file === undefined) throw unknownFile(fileId, job.files.length)
    events = []
    fromCache = false
    unkept = false
    const outcome = await outcomeOf(file)
    return {
      fileId,
      outcome,
      events,
      ...(fromCache ? { fromCache: true } : {}),
      ...(unkept ? { unkept: true } : {}),
    }
  }

  let last: Promise<unknown> = Promise.resolve()
  return {
    extract(fileId) {
      const extraction = last.then(() => run(fileId))
      last = extraction.catch(() => {})
      return extraction
    },
    async settle() {
      await last
      const settled = await cache?.settle()
      if (settled == null || cache === null) return null
      // By its code alone, so every thread that met the refusal says the same line, and the pool
      // says it once.
      const refusal = errorCode(settled.refused) ?? describeThrown(settled.refused)
      return `The extraction cache at ${cache.directory} could not be written (${refusal}), so a later scan extracts these files again.`
    },
  }
}

// The entry keeps where in the file's events the import resolver spoke, but cannot tell whether
// its configuration still makes it say so: a line is said again only where checking the entry said
// it too, and a line the check said that the entry has no place for extracts the file again.
function replayedEvents(
  kept: readonly ExtractionEvent[],
  asked: readonly ExtractionEvent[],
): readonly ExtractionEvent[] | null {
  const askedLines = new Set(asked.flatMap((event) => resolverLine(event) ?? []))
  const keptLines = new Set(kept.flatMap((event) => resolverLine(event) ?? []))
  for (const line of askedLines) if (!keptLines.has(line)) return null
  return kept.filter((event) => {
    const line = resolverLine(event)
    return line === null || askedLines.has(line)
  })
}

/** What the fold tells one import resolver line from another by. */
function resolverLine(event: ExtractionEvent): string | null {
  switch (event.kind) {
    case "resolver-log":
      return JSON.stringify([event.kind, event.plugin, event.level, event.message])
    case "resolver-fault":
      return JSON.stringify([event.kind, event.once, event.message])
    default:
      return null
  }
}

// A timeout depends on the machine and its load, a tree that was not released on the plugin's own
// state, and a companion parse that threw on the parser as much as the text, so none is an outcome
// of the texts read.
function isKept(
  result: FilePipelineResult,
  events: readonly ExtractionEvent[],
): result is ExtractedFile | ParseFailedFile {
  if (result.kind === "parse-timeout") return false
  if (result.kind === "extracted" && result.timeoutEvents.length > 0) return false
  return !events.some(
    (event) => event.kind === "tree-release-failure" || event.kind === "companion-unparsed",
  )
}

async function loadSourceFile(
  workspaceRoot: string,
  discovered: DiscoveredFile,
): Promise<SourceFile> {
  const absolute = resolve(workspaceRoot, discovered.fsPath)
  const content = await readFile(absolute, "utf8")
  return { path: discovered.path, content: normalizeLineTerminators(content) }
}

export function normalizeLineTerminators(content: string): string {
  return content.includes("\r") ? content.replace(/\r\n?/g, "\n") : content
}

function unknownFile(fileId: number, count: number): CoreError {
  return new CoreError(
    `Internal error: asked to extract file ${fileId} of a scan that discovered ${count}\n${REPORT_BUG}`,
    { code: "scan-file-unknown" },
  )
}
