import { resolve } from "node:path"
import { buildDiff, DiffError, type GitRenameMap, writeCanonicalDiff } from "@aburi/diff"
import {
  formatCallResolutionLine,
  type ProjectDiffOptions,
  projectDiff,
  projectDiffAnnotations,
  projectDiffSummaryLine,
} from "@aburi/markdown-projection"
import type { ChangedSourceOf, IR, IRRef, SymbolChangeStatus } from "@aburi/types"
import {
  ANNOTATIONS_JSON_FILENAME,
  DIFF_FULL_MD_FILENAME,
  DIFF_JSON_FILENAME,
  DIFF_MD_FILENAME,
  extractionCacheDir,
  resolveOutputDir,
} from "../artifact-paths"
import type { OutputFormat } from "../cli-options"
import { loadPinnedConfig, type PinnedConfig, pinConfig } from "../config-load"
import type { LogLevel } from "../env"
import { CliError, errorMessage, internalFault, unplacedErrorCode } from "../errors"
import { EXIT, type ExitCode } from "../exit-codes"
import {
  changeScope,
  evaluateFailOn,
  type FailOnClause,
  type FailOnScope,
  parseFailOn,
  type TrippedClause,
  uncountedDuplicates,
  uncountedRenames,
  unreadRoutes,
} from "../fail-on"
import { markedBy } from "../gate-test-files"
import { readGeneratorInfo } from "../generator-info"
import type { GitRunner } from "../git/runner"
import { readIR } from "../ir-io"
import { createLogger, type LogWrite, writeToStderr } from "../logger"
import {
  createOutputDir,
  type OutputCommand,
  removeOutputFile,
  writeOutputFile,
  writeOutputFileInChunks,
} from "../output-file"
import { requireWorkerCount } from "../parser-concurrency"
import { refuseCommitWithoutRefs, requireSourceUrl, sourceUrlFrom } from "../source-url"
import { parseFilter, unlistedTripped } from "../status-filter"
import type { WarnFn } from "../warn"
import { changedSourceIn, type SideTexts } from "./changed-files"
import { type BaseRevision, resolveGate, writtenGate } from "./diff-gate"
import { chooseInputs, type DiffInputs } from "./diff-inputs"
import {
  type DiffProgress,
  type DiffSide,
  type RevisionScanContext,
  type ScanPair,
  scanRevisions,
} from "./diff-revisions"
import {
  faultedSides,
  warnAboutComparison,
  warnOnUncountedDuplicates,
  warnOnUncountedRenames,
  warnOnUnreadRoutes,
} from "./diff-warnings"
import { claimGraphView, removeGraphView, writeGraphView } from "./graph"

export function classifyDiffError(error: DiffError): CliError {
  switch (error.code) {
    case "schema-mismatch":
    case "invalid-line-fuzz":
    case "invalid-name-signature-threshold":
    case "name-signature-candidates-exceeded":
    case "ir-shape-invalid":
    case "ir-identity-collision":
      return new CliError(error.message, "config-error", { cause: error })
    case "slice-invariant-violated":
      return internalFault("", error.message, error)
    default:
      return unplacedErrorCode("", "diff", error, error.code)
  }
}

export interface DiffOptions {
  cwd?: string
  refSpec?: string | null
  base?: string | null
  head?: string | null
  outputDir?: string
  /** Undefined writes what the config's `output.format` says, or both. */
  format?: OutputFormat
  /** Also write the graph view of the head, the diff laid over it, to `graph/` under the output directory. */
  graph?: boolean
  /** Undefined holds the diff to the config's `diff.failOn`, the base revision's for a ref diff. */
  failOn?: string | readonly string[]
  /** Undefined follows the config's `diff.failOnScope`, read from where the clauses are. */
  failOnScope?: FailOnScope
  configPath?: string
  /** The config the base scan of a ref diff reads: a file, or `base` for the base revision's own copy. */
  baseConfig?: string
  /** Undefined follows the config's `output.compact`. */
  compact?: boolean
  maxBytes?: number
  /** The statuses whose changes `diff.md` lists: the `--filter` value, or a list of them. */
  filter?: string | readonly SymbolChangeStatus[]
  /** What each location in `diff.md` links to, with `{commit}`, `{path}` and `{line}` filled in. */
  sourceUrl?: string
  /** Also write `annotations.json`, the report's entries placed at their Symbols' lines. */
  annotations?: boolean
  parallelScans?: boolean
  /** Parser workers for each of the two scans; undefined sizes them to the machine. */
  concurrency?: number
  /** `false` keeps no extraction cache for the two scans, which otherwise share one. */
  cache?: boolean
  logLevel?: LogLevel
  /** Where the scans' and the matcher's log lines go (default: stderr). */
  log?: LogWrite
  progress?: (progress: DiffProgress) => void
  git?: GitRunner
  warn?: WarnFn
}

export interface DiffReport {
  diffJsonPath: string | null
  diffMdPath: string | null
  diffFullMdPath: string | null
  /** The page that opens the graph view, when the run wrote one. */
  graphPath: string | null
  annotationsPath: string | null
  summaryLine: string
  callResolutionLine: string | null
  triggered: TrippedClause | null
  faultedScans: readonly DiffSide[] | null
  exitCode: ExitCode
}

export async function runDiff(options: DiffOptions): Promise<DiffReport> {
  const cwd = options.cwd ?? process.cwd()
  const warn = options.warn ?? ((m: string) => process.stderr.write(`${m}\n`))
  const failOn = options.failOn === undefined ? undefined : parseFailOnValues(options.failOn)
  const filter: Pick<ProjectDiffOptions, "statuses"> =
    options.filter === undefined ? {} : { statuses: parseFilter(options.filter) }
  if (
    options.maxBytes !== undefined &&
    (!Number.isInteger(options.maxBytes) || options.maxBytes <= 0)
  ) {
    throw new CliError(
      `--max-bytes must be a positive integer (got ${String(options.maxBytes)}).`,
      "input-error",
    )
  }
  requireWorkerCount(options.concurrency)
  if (options.sourceUrl !== undefined) requireSourceUrl(options.sourceUrl)
  let pinned: PinnedConfig | null = null
  const pinConfigOnce = async (): Promise<PinnedConfig> => {
    pinned ??= await pinConfig(cwd, options.configPath)
    return pinned
  }
  const inputs = chooseInputs(options)
  if (options.sourceUrl !== undefined && inputs.kind !== "refs") {
    refuseCommitWithoutRefs(options.sourceUrl)
  }
  if (options.baseConfig !== undefined && inputs.kind !== "refs") {
    throw new CliError(
      "--base-config names the config the base scan of `aburi diff <base>..<head>` reads, and IR files compared with --base and --head are not scanned: scan the base with that config, or compare refs.",
      "input-error",
    )
  }
  const loaded = await loadPinnedConfig(await pinConfigOnce())
  const { config } = loaded
  const headGate = writtenGate(loaded, cwd)
  const outputDir = resolveOutputDir(
    cwd,
    options.outputDir,
    options.outputDir === undefined ? config.output?.dir : undefined,
  )
  await createOutputDir("diff", outputDir, cwd)
  // Refused before the report goes, so that a run that refuses removes nothing.
  if (options.graph === true) await claimGraphView("diff", outputDir)
  await removeDiffReport("diff", outputDir)
  if (options.graph === true) await removeGraphView("diff", outputDir)
  const compared = await readSides(inputs, {
    cwd,
    git: options.git,
    logLevel: options.logLevel,
    pinConfigOnce,
    warn,
    log: options.log ?? writeToStderr,
    progress: options.progress,
    parallelScans: options.parallelScans,
    concurrency: options.concurrency,
    cacheDirectory: options.cache === false ? null : extractionCacheDir(outputDir),
    outputDir,
    baseConfig: options.baseConfig,
  })
  options.progress?.({ kind: "comparing" })

  const generator = await readGeneratorInfo()
  let diff: BuiltDiff
  try {
    diff = buildDiff({
      baseIR: compared.baseIR,
      headIR: compared.headIR,
      base: irRef(compared.base, compared.baseIR, compared.configs?.base),
      head: irRef(compared.head, compared.headIR, compared.configs?.head),
      generator,
      ...(compared.gitRenames === null ? {} : { gitRenames: compared.gitRenames }),
      nameSignatureThreshold: config.diff?.nameSignatureThreshold ?? null,
      // The matcher writes only debug lines, and tracing them walks what it left unpaired, so a run
      // at any other level is spared the walk.
      ...(options.logLevel === "debug"
        ? { logger: createLogger({ minimum: "debug", write: options.log ?? writeToStderr }) }
        : {}),
    })
  } catch (error) {
    if (error instanceof DiffError) throw classifyDiffError(error)
    throw error
  }

  const { changedFiles } = compared
  const changedSource =
    changedFiles === null ? {} : { changedSource: changedSourceIn(diff.symbols, changedFiles) }
  // The head's call graph says who calls each changed Symbol; diff.json does not hold it.
  const written = await writeDiffReport(
    "diff",
    diff,
    outputDir,
    {
      format: reportFormat(options.format, config.output?.format),
      compact: options.compact ?? config.output?.compact ?? false,
      ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
    },
    {
      ...filter,
      ...changedSource,
      head: compared.headIR,
      emoji: config.output?.emoji ?? true,
      ...(options.sourceUrl === undefined
        ? {}
        : { sourceUrl: sourceUrlFrom(options.sourceUrl, compared.commits) }),
    },
    warn,
  )
  const annotationsPath =
    options.annotations === true
      ? await writeAnnotations(diff, outputDir, {
          ...changedSource,
          head: compared.headIR,
          emoji: config.output?.emoji ?? true,
          compact: options.compact ?? config.output?.compact ?? false,
          ...(compared.commits === null ? {} : { commits: compared.commits }),
        })
      : null
  const graphPath =
    options.graph === true
      ? await writeGraphView(
          "diff",
          outputDir,
          { ir: compared.headIR, diff, ...changedSource },
          warn,
        )
      : null
  const gate = await resolveGate(
    { clauses: failOn, scope: options.failOnScope },
    headGate,
    compared.baseRevision,
    {
      cwd,
      git: options.git,
      configPath: options.configPath,
      areScannedAlike: compared.configs === null,
      warn,
    },
  )
  const scanned = { diff, documents: { base: compared.baseIR, head: compared.headIR } }
  const gated = gate.isTestFile === null ? scanned : markedBy(gate.isTestFile, scanned)
  const scope = gate.scope === undefined ? undefined : changeScope(gate.scope, gated.documents)
  const { firstTriggered: tripped } = evaluateFailOn(
    gate.clauses,
    gated.diff,
    scope,
    gated.documents,
  )
  const firstTriggered =
    tripped === null || gate.setBy === null ? tripped : { ...tripped, setBy: gate.setBy }
  const faultedScans = faultedSides(compared.scans)
  const exitCode: ExitCode =
    firstTriggered === null && (faultedScans === null || faultedScans.length === 0)
      ? EXIT.SUCCESS
      : EXIT.GATE

  warnAboutComparison(
    { ...compared, notCompared: diff.notCompared, partlyRead: diff.partlyRead },
    warn,
  )
  warnOnUncountedDuplicates(uncountedDuplicates(gate.clauses, gated.diff, scope), gate.setBy, warn)
  warnOnUnreadRoutes(unreadRoutes(gate.clauses, gated.documents), gate.setBy, warn)
  warnOnUncountedRenames(uncountedRenames(gate.clauses, gated.diff, scope), gate.setBy, warn)
  if (firstTriggered !== null && filter.statuses !== undefined && written.diffMdPath !== null) {
    const unlisted = unlistedTripped(firstTriggered, filter.statuses)
    if (unlisted !== null) warn(unlisted)
  }
  const callResolution = compared.headIR.stats.callResolution
  return {
    ...written,
    graphPath,
    annotationsPath,
    summaryLine: projectDiffSummaryLine(diff),
    callResolutionLine:
      callResolution === undefined ? null : formatCallResolutionLine(callResolution),
    triggered: firstTriggered,
    faultedScans,
    exitCode,
  }
}

function parseFailOnValues(failOn: string | readonly string[]): FailOnClause[] {
  const values = [failOn].flat()
  // No value at all is refused as an empty one is: either would leave the gate checking nothing.
  return (values.length === 0 ? [""] : values).flatMap((value) => parseFailOn(value))
}

/** Removes the report an earlier run left, which a caller would otherwise take for this run's. */
export async function removeDiffReport(command: OutputCommand, outputDir: string): Promise<void> {
  for (const [artefact, filename] of [
    ["the diff JSON", DIFF_JSON_FILENAME],
    ["the diff Markdown", DIFF_MD_FILENAME],
    ["the uncapped diff Markdown", DIFF_FULL_MD_FILENAME],
    ["the diff annotations", ANNOTATIONS_JSON_FILENAME],
  ] as const) {
    await removeOutputFile({ command, artefact, path: resolve(outputDir, filename) })
  }
}

export type BuiltDiff = ReturnType<typeof buildDiff>

interface ComparedSides {
  baseIR: IR
  headIR: IR
  base: Pick<IRRef, "ref" | "mergeBaseOf">
  head: Pick<IRRef, "ref">
  gitRenames: GitRenameMap | null
  scans: ScanPair | null
  commits: Record<DiffSide, string> | null
  baseRevision: BaseRevision | null
  configs: Partial<Record<DiffSide, string>> | null
  changedFiles: SideTexts | null
}

async function readSides(inputs: DiffInputs, context: RevisionScanContext): Promise<ComparedSides> {
  if (inputs.kind === "refs") {
    const scanned = await scanRevisions(inputs.spec, context)
    const { base, head, mergeBase } = inputs.spec
    return {
      ...scanned,
      // No ref names a merge base, so its commit does.
      base: mergeBase === true ? { ref: scanned.commits.base, mergeBaseOf: base } : { ref: base },
      head: { ref: head },
      baseRevision: { commit: scanned.commits.base, spelled: scanned.spelled.base },
    }
  }
  return {
    baseIR: await readIR(resolve(context.cwd, inputs.base)),
    headIR: await readIR(resolve(context.cwd, inputs.head)),
    base: { ref: inputs.base },
    head: { ref: inputs.head },
    gitRenames: null,
    scans: null,
    commits: null,
    baseRevision: null,
    configs: null,
    changedFiles: null,
  }
}

export type WrittenReport = Pick<DiffReport, "diffJsonPath" | "diffMdPath" | "diffFullMdPath">

/** What the report holds, and whether the flag or the config said so, which a warning names. */
export interface ReportFormat {
  readonly kind: OutputFormat
  readonly setBy: "flag" | "config"
}

export function reportFormat(
  flag: OutputFormat | undefined,
  configured: OutputFormat | undefined,
): ReportFormat {
  if (flag !== undefined) return { kind: flag, setBy: "flag" }
  return { kind: configured ?? "both", setBy: "config" }
}

export async function writeDiffReport(
  command: OutputCommand,
  diff: BuiltDiff,
  outputDir: string,
  options: {
    readonly format: ReportFormat
    readonly compact: boolean
    readonly maxBytes?: number
  },
  projection: Pick<
    ProjectDiffOptions,
    "statuses" | "head" | "sourceUrl" | "emoji" | "changedSource"
  >,
  warn: WarnFn,
): Promise<WrittenReport> {
  const format = options.format.kind
  const written: WrittenReport = { diffJsonPath: null, diffMdPath: null, diffFullMdPath: null }
  if (format !== "md") {
    const diffJsonPath = resolve(outputDir, DIFF_JSON_FILENAME)
    const serialization = { format: options.compact ? "compact" : "pretty" } as const
    try {
      await writeOutputFileInChunks(
        { command, artefact: "the diff JSON", path: diffJsonPath },
        (write) => writeCanonicalDiff(diff, write, serialization),
      )
    } catch (error) {
      if (error instanceof CliError) throw error
      throw new CliError(
        `Failed to serialize the diff for ${diffJsonPath}: ${errorMessage(error)}`,
        "config-error",
        { cause: error },
      )
    }
    written.diffJsonPath = diffJsonPath
  }
  if (format === "json") {
    const under =
      options.format.setBy === "flag" ? "--format json" : 'the config\'s output.format "json"'
    if (options.maxBytes !== undefined) {
      warn(
        `⚠ --max-bytes has no effect under ${under}: the cap applies to ${DIFF_MD_FILENAME}, which this run does not write.`,
      )
    }
    if (projection.statuses !== undefined) {
      warn(
        `⚠ --filter has no effect under ${under}: it narrows ${DIFF_MD_FILENAME}, which this run does not write, and ${DIFF_JSON_FILENAME} holds every change.`,
      )
    }
    if (projection.sourceUrl !== undefined) {
      warn(
        `⚠ --source-url has no effect under ${under}: it links the locations of ${DIFF_MD_FILENAME}, which this run does not write.`,
      )
    }
    return written
  }
  const diffMdPath = resolve(outputDir, DIFF_MD_FILENAME)
  const uncapped = projectDiff(diff, projection)
  let markdown = uncapped
  if (options.maxBytes !== undefined && Buffer.byteLength(uncapped, "utf8") > options.maxBytes) {
    const fullMdPath = resolve(outputDir, DIFF_FULL_MD_FILENAME)
    await writeOutputFile(
      { command, artefact: "the uncapped diff Markdown", path: fullMdPath },
      uncapped,
    )
    written.diffFullMdPath = fullMdPath
    markdown = projectDiff(diff, {
      ...projection,
      maxBytes: options.maxBytes,
      fullReportLocation: `\`${DIFF_FULL_MD_FILENAME}\` beside \`${DIFF_MD_FILENAME}\``,
    })
    const bytes = Buffer.byteLength(markdown, "utf8")
    if (bytes > options.maxBytes) {
      warn(
        `⚠ ${DIFF_MD_FILENAME} is ${bytes} bytes, over the ${options.maxBytes} requested: every section was dropped and ${headingParts(diff, projection)} alone exceed it. Raise --max-bytes.`,
      )
    }
  }
  await writeOutputFile({ command, artefact: "the diff Markdown", path: diffMdPath }, markdown)
  written.diffMdPath = diffMdPath
  return written
}

async function writeAnnotations(
  diff: BuiltDiff,
  outputDir: string,
  options: {
    readonly head: IR
    readonly emoji: boolean
    readonly compact: boolean
    readonly commits?: Readonly<Record<DiffSide, string>>
    readonly changedSource?: ChangedSourceOf
  },
): Promise<string> {
  const path = resolve(outputDir, ANNOTATIONS_JSON_FILENAME)
  const document = projectDiffAnnotations(diff, {
    head: options.head,
    emoji: options.emoji,
    ...(options.commits === undefined ? {} : { commits: options.commits }),
    ...(options.changedSource === undefined ? {} : { changedSource: options.changedSource }),
  })
  await writeOutputFile(
    { command: "diff", artefact: "the diff annotations", path },
    `${JSON.stringify(document, null, options.compact ? undefined : 2)}\n`,
  )
  return path
}

/** What a capped report still holds once every section is dropped, the cap's own note included. */
function headingParts(diff: BuiltDiff, { statuses }: Pick<ProjectDiffOptions, "statuses">): string {
  const filtered =
    statuses !== undefined && diff.symbols.some((change) => !statuses.includes(change.status))
  const parts = [
    "the title",
    "the summary",
    ...(diff.base.config === undefined && diff.head.config === undefined
      ? []
      : ["the configs' note"]),
    ...(diff.matching === undefined ? [] : ["the threshold's note"]),
    ...(filtered ? ["the filter's note"] : []),
    "the note that says so",
  ]
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
}

function irRef(
  side: Pick<IRRef, "ref" | "mergeBaseOf">,
  ir: IR,
  config: string | undefined,
): IRRef {
  return { ...side, irSchema: ir.$schema, ...(config === undefined ? {} : { config }) }
}
