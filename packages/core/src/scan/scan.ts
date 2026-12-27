import { mkdir, writeFile } from "node:fs/promises"
import { dirname, isAbsolute } from "node:path"
import {
  type Component,
  type Config,
  type EffectPlugin,
  type FrameworkPlugin,
  GRAMMAR_REVISION_PATTERN,
  type IR,
  IR_SCHEMA_URL,
  type LanguageId,
  type LanguagePlugin,
  type Logger,
  type ModuleDirectives,
  type RelativePath,
  type UnresolvedCallDiagnostic,
  type VocabRegistry,
  type WorkspaceManager,
} from "@aburi/types"
import { resolveCallGraph } from "../callgraph"
import { type SerializeOptions, serializeCanonical } from "../canonical"
import { groupBy } from "../collections"
import { frameworkDetectionTable, type WorkspacePackage } from "../component-manifest"
import { matchEndpoints, routeClassMembers, routeReferences } from "../endpoints/endpoints"
import { CoreError } from "../errors"
import { logicFingerprint } from "../fingerprint"
import { sha256Hex } from "../fingerprint/hash"
import { assertIRIntegrity } from "../integrity"
import { silentLogger } from "../logger"
import {
  enrichWithLsp,
  type LspAnswers,
  type OnServerProcess,
  type ServerFactory,
  withHintUsage,
} from "../lsp"
import { compareBy } from "../order"
import { propagateEffects } from "../propagate"
import { buildKnownPackageTest } from "./attribute"
import type { ClassifyFailure } from "./classify-calls"
import { componentImportEdges } from "./component-edges"
import { discoverFiles, type SkippedFile, type UnrepresentableFile } from "./discover"
import {
  buildPluginRefs,
  buildStats,
  compareDependencies,
  projectSymbolEdges,
  recordedGrammarRevision,
  sortComponents,
  uniqueSorted,
} from "./document"
import {
  type ExtractionFailure,
  extractFiles,
  type ParseErrorRecord,
  type ParsePoolFactory,
} from "./extract-files"
import type { ExtractionCacheSettings } from "./extraction-cache"
import { markGeneratedFiles, withGeneratedCallCensus } from "./generated-files"
import { languageFileDrops } from "./language-drops"
import { moduleTypes, projectSurroundings } from "./module-types"
import { readFilePackages } from "./packages"
import { partlyReadFiles } from "./partly-read"
import type { TreeReleaseFailure } from "./pipeline"
import { withPublicApiSources } from "./public-api"
import { buildLanguageRouter, type LanguageRouter } from "./route"
import { markTestFiles, testFilePredicate } from "./test-files"
import type { ClassifyTimeoutEvent, ParseTimeoutEvent } from "./timeout"
import { type UnreadLanguage, unreadLanguages } from "./unread-languages"
import type { UndeclaredVocabOccurrence } from "./vocab"
import type { PassesOverDirectory } from "./walk"

export type { ExtractionFailure, ParseErrorRecord } from "./extract-files"

/**
 * Where a scan is, for a caller that shows it. The phases are entered in this order, each once:
 * `discovering`; `extracting`, sent before each file and once more when the last one is done;
 * then `resolving`, everything after extraction.
 */
export type ScanProgress =
  | { readonly phase: "discovering" }
  | {
      readonly phase: "extracting"
      /** Files extracted so far, counting up to `total`. */
      readonly done: number
      /** Files the scan will extract. */
      readonly total: number
    }
  | { readonly phase: "resolving" }

export interface ScanInput {
  workspaceRoot: string
  /**
   * Absolute: the checkout of the same repository whose installed dependencies stand in for the
   * workspace's, when the workspace is a checkout made without them. A language server is started
   * there too.
   */
  installedRoot?: string
  config: Config
  /**
   * Patterns the walk passes over beside the config's `ignore`, read as it reads those: what the
   * caller wrote into the workspace, which is no source of it. Unlike the config they are no part
   * of the extraction cache's key: they change which files are read, not what reading one gives.
   */
  passOver?: readonly string[]
  /** `passOver` for a directory told by what it holds, wherever in the workspace it stands. */
  passesOverDirectory?: PassesOverDirectory
  languages: readonly LanguagePlugin[]
  frameworks: readonly FrameworkPlugin[]
  effects: readonly EffectPlugin[]
  registry: VocabRegistry
  logger?: Logger
  workspaceManagers?: readonly WorkspaceManager[]
  components?: readonly Component[]
  /**
   * Every package of the workspace: what a bare import specifier is matched against to find the
   * Component it imports, to tell a workspace package from one outside the workspace, and, by its
   * entry points, to find the file a call into the package by its name reaches. Left out,
   * every package imported by its name, with no `paths` key mapping it, reads as one outside the
   * workspace, and `ImportEdge.origins` names it as the package a decorator comes from.
   */
  workspacePackages?: readonly WorkspacePackage[]
  generator?: { name: string; version: string }
  lspServerFactory?: ServerFactory
  /**
   * Languages to leave out of LSP enrichment, as if their servers were lost before the first file.
   * Unlike a change to the config, they are no part of the extraction cache's key.
   */
  withoutLspFor?: readonly LanguageId[]
  /**
   * Set to have the scan keep what language servers answer, to `noLspAnswers()` the first time: it
   * asks nothing about a file an earlier scan's `lspAnswers` still hold for, and starts no server
   * where none is left to ask about.
   */
  lspAnswers?: LspAnswers
  /**
   * Told of each language server's process as it starts and once it has ended, so that whoever
   * stops the scan's thread can end what the thread leaves running.
   */
  onLspServerProcess?: OnServerProcess
  /** Without one, or when it answers `null`, the scan extracts one file at a time on its own thread. */
  parsePool?: ParsePoolFactory
  /** Left out, every file is extracted and none is kept for a later scan. */
  cache?: ExtractionCacheSettings
  onProgress?: (progress: ScanProgress) => void
  /**
   * Checked before each file the scan extracts and before each phase up to call resolution, and
   * heeded at once while a language server is waited for, which is shut down; once aborted, the
   * scan rejects with its reason.
   */
  signal?: AbortSignal
}

export interface ScanResult {
  ir: IR
  parseErrors: readonly ParseErrorRecord[]
  skipped: readonly SkippedFile[]
  timeoutEvents: readonly ClassifyTimeoutEvent[]
  parseTimeouts: readonly ParseTimeoutEvent[]
  unresolvedCalls: readonly UnresolvedCallDiagnostic[]
  extractionFailures: readonly ExtractionFailure[]
  treeReleaseFailures: readonly TreeReleaseFailure[]
  /**
   * Each effect plugin's throw, or answer of the wrong kind, from `classify` (read as its `null`) or
   * `dropsCall` (read as `false`), in file order.
   */
  classifyFailures: readonly ClassifyFailure[]
  undeclaredVocab: readonly UndeclaredVocabOccurrence[]
  unrepresentableFiles: readonly UnrepresentableFile[]
  lspWarnings: readonly string[]
  /**
   * The languages an answer of a language server was read for, one an earlier scan kept included,
   * whether or not the server was then lost.
   */
  lspAnsweredLanguages: readonly LanguageId[]
  /** For a later scan's `lspAnswers`; absent where this one kept none. */
  lspAnswers?: LspAnswers
  unreadLanguages: readonly UnreadLanguage[]
  /**
   * By path, a hash of the text of each file whose Symbols the IR may hold, which tells a caller
   * that kept an earlier scan's which file was moved.
   */
  contentHashes: ReadonlyMap<string, string>
}

export async function scan(input: ScanInput): Promise<ScanResult> {
  assertWorkspaceRootAbsolute(input.workspaceRoot)
  assertRegistryCurrent(input.registry)
  const router = languageRouterFor(input.languages)
  const logger = input.logger ?? silentLogger
  const progress = input.onProgress ?? (() => {})
  const { signal } = input
  signal?.throwIfAborted()

  const discoverOptions: Parameters<typeof discoverFiles>[0] = {
    workspaceRoot: input.workspaceRoot,
    ignore: [...(input.config.ignore ?? []), ...(input.passOver ?? [])],
    passesOverDirectory: input.passesOverDirectory,
    languageDrops: languageFileDrops(input.languages),
    respectGitignore: input.config.respectGitignore ?? true,
    languageExtensions: router.knownExtensions,
  }
  if (input.config.maxFileSizeBytes !== undefined) {
    discoverOptions.maxFileSizeBytes = input.config.maxFileSizeBytes
  }
  progress({ phase: "discovering" })
  const discovered = await discoverFiles(discoverOptions)
  const packages = await readFilePackages(
    input.workspaceRoot,
    discovered.packageManifests,
    frameworkDetectionTable(input.registry),
  )

  signal?.throwIfAborted()
  const extracted = await extractFiles({
    workspaceRoot: input.workspaceRoot,
    ...(input.installedRoot === undefined ? {} : { installedRoot: input.installedRoot }),
    files: discovered.files,
    config: input.config,
    components: input.components ?? [],
    workspacePackages: input.workspacePackages ?? [],
    packages,
    languages: input.languages,
    frameworks: input.frameworks,
    effects: input.effects,
    registry: input.registry,
    logger,
    ...(input.parsePool === undefined ? {} : { parsePool: input.parsePool }),
    ...(input.cache === undefined ? {} : { cache: input.cache }),
    progress: (done, total) => progress({ phase: "extracting", done, total }),
    ...(signal === undefined ? {} : { signal }),
  })
  progress({ phase: "resolving" })
  const { symbols } = extracted

  symbols.sort(compareBy((symbol) => symbol.id))

  const enrichmentInput: Parameters<typeof enrichWithLsp>[0] = {
    symbols,
    workspaceRoot: input.workspaceRoot,
    fileContents: extracted.fileContents,
    lspConfig: input.config.lsp,
    languageIds: input.languages.map((plugin) => plugin.manifest.languageId),
    thisBindings: extracted.thisBindings,
    logger,
  }
  if (input.installedRoot !== undefined) enrichmentInput.installedRoot = input.installedRoot
  if (input.withoutLspFor !== undefined) {
    enrichmentInput.withoutLanguages = new Set(input.withoutLspFor)
  }
  const discoveredPaths = new Set(discovered.files.map((file) => file.path))
  if (input.lspAnswers !== undefined && input.config.lsp?.enabled === true) {
    enrichmentInput.keeping = {
      answers: input.lspAnswers,
      typesOf: moduleTypes({
        fileContents: extracted.fileContents,
        files: discoveredPaths,
        importsByFile: extracted.importsByFile,
        specifierPaths: extracted.specifierPaths,
        packages: input.workspacePackages ?? [],
        layoutOf: (file) => router.layoutOf(file),
        surroundings: await projectSurroundings(input.workspaceRoot, discovered.projectFiles),
      }),
    }
  }
  if (input.lspServerFactory !== undefined) enrichmentInput.serverFactory = input.lspServerFactory
  if (input.onLspServerProcess !== undefined) {
    enrichmentInput.onServerProcess = input.onLspServerProcess
  }
  if (signal !== undefined) enrichmentInput.signal = signal
  const enrichment = await enrichWithLsp(enrichmentInput)
  const enrichedSymbols = enrichment.symbols
  enrichedSymbols.sort(compareBy((symbol) => symbol.id))

  signal?.throwIfAborted()
  const isTestFile = testFilePredicate(input.config)
  const skipped = [...discovered.skipped, ...extracted.skipped].sort(compareBy((file) => file.path))
  const withdrawn = new Set(extracted.skipped.map((file) => file.path))
  const components = await withPublicApiSources({
    workspaceRoot: input.workspaceRoot,
    respectGitignore: input.config.respectGitignore ?? true,
    configIgnore: input.config.ignore ?? [],
    ...(input.installedRoot === undefined ? {} : { installedRoot: input.installedRoot }),
    components: input.components ?? [],
    files: new Set(
      discovered.files.map((file) => file.path).filter((path) => !withdrawn.has(path)),
    ),
    router,
    logger,
  })
  const callGraph = resolveCallGraph({
    symbols: enrichedSymbols,
    references: routeReferences(extracted.routeDeclarations),
    classMembers: routeClassMembers(extracted.routeDeclarations),
    importsByFile: extracted.importsByFile,
    receiverHints: enrichment.receiverHints,
    implementerHints: enrichment.implementerHints,
    dynamicCallSites: extracted.dynamicCallSites,
    declaredReceiverTypes: extracted.declaredReceiverTypes,
    importedReceivers: extracted.importedReceivers,
    unboundHeads: extracted.unboundHeads,
    localHeads: extracted.localHeads,
    wrappedReferences: extracted.wrappedReferences,
    classHeritages: extracted.classHeritages,
    declaredInterfaces: extracted.declaredInterfaces,
    isTestFile,
    injections: extracted.injections,
    providers: extracted.providers,
    thisBindings: extracted.thisBindings,
    valueTypes: extracted.valueTypes,
    returnSources: extracted.returnSources,
    receiverCalls: extracted.receiverCalls,
    specifierPaths: extracted.specifierPaths,
    workspacePackageNames: new Set((input.workspacePackages ?? []).map((pkg) => pkg.name)),
    isKnownPackage: buildKnownPackageTest(packages),
    moduleFiles: moduleFilesOf(extracted.importsByFile.keys(), router),
    moduleLayouts: router.moduleLayouts,
    separatePackages: extracted.separatePackages,
    exportedNames: extracted.exportedNames,
    publicSurfaces: components,
    unreadFiles: new Set(skipped.map((file) => file.path)),
  })
  // Neither the census, which leaves `external` out of its rate, nor the diff says a call stopped
  // here, and a path alias the language cannot read looks like a package.
  for (const [specifier, calls] of callGraph.foreignNamesakes) {
    logger.warn(
      `${specifier} maps to no file the scan read and names no workspace package, so ${calls === 1 ? "1 call through it ends" : `${calls} calls through it end`} unresolved, though a workspace Symbol shares the name. If it is a path alias, map it in a tsconfig the scan reads.`,
    )
  }
  const symbolEdges = projectSymbolEdges(callGraph.edges)
  const componentEdges = componentImportEdges({
    importsByFile: extracted.importsByFile,
    withdrawn,
    components: input.components ?? [],
    packages: input.workspacePackages ?? [],
    specifierPaths: extracted.specifierPaths,
    files: discoveredPaths,
    layoutOf: (file) => router.layoutOf(file),
  })
  for (const { name, components } of componentEdges.contested) {
    logger.warn(
      `${name} names a package in each of the Components ${components.join(", ")}, so an import of it draws no Component edge.`,
    )
  }

  const propagation = propagateEffects({
    symbols: callGraph.symbols,
    edges: callGraph.edges,
  })
  const endpoints = matchEndpoints({
    symbols: markTestFiles(propagation.symbols, isTestFile),
    routeDeclarations: extracted.routeDeclarations,
    references: callGraph.references,
    classesHolding: callGraph.classesHolding,
    match: input.config.matchEndpoints !== false,
  })
  const propagatedSymbols = markGeneratedFiles(
    endpoints.symbols.map((s) =>
      s.dropped
        ? s
        : {
            ...s,
            fingerprint: { ...s.fingerprint, logic: logicFingerprint(s) },
          },
    ),
    extracted.fileContents,
  )

  const stats = buildStats({
    totalFiles: discovered.files.length + discovered.skipped.length,
    parsedFiles: discovered.files.length - extracted.skipped.length,
    skipped,
    symbols: propagatedSymbols,
    timeoutEvents: extracted.timeoutEvents,
    classifyFailures: extracted.classifyFailures,
    declinedCalls: extracted.declinedCalls,
    partlyRead: partlyReadFiles(extracted.parseErrors, extracted.fileContents),
    propagation: propagation.stats,
    lspEnrichment:
      enrichment.stats === undefined
        ? undefined
        : withHintUsage(enrichment.stats, callGraph.lspHintUsage),
    callResolution: withGeneratedCallCensus(
      callGraph.stats,
      propagatedSymbols,
      callGraph.diagnostics,
    ),
  })

  const workspace: IR["workspace"] = {
    root: ".",
    managers: [...(input.workspaceManagers ?? [])],
    languages: uniqueSorted(input.languages.map((l) => l.manifest.languageId)),
  }

  const ir: IR = {
    $schema: IR_SCHEMA_URL,
    generator: {
      name: input.generator?.name ?? "@aburi/core",
      version: input.generator?.version ?? "0.0.0",
      plugins: buildPluginRefs(input),
    },
    workspace,
    components: sortComponents(
      components.map((component) => {
        const publicModules = callGraph.publicModules.get(component.id)
        return publicModules === undefined
          ? component
          : { ...component, publicModules: [...publicModules] }
      }),
    ),
    symbols: propagatedSymbols,
    dependencies: [...symbolEdges, ...endpoints.dependencies, ...componentEdges.dependencies].sort(
      compareDependencies,
    ),
    moduleDirectives: moduleDirectives(extracted.directives),
    stats,
  }

  assertIRIntegrity(ir)

  return {
    ir,
    parseErrors: extracted.parseErrors,
    skipped,
    timeoutEvents: extracted.timeoutEvents,
    parseTimeouts: extracted.parseTimeouts,
    unresolvedCalls: callGraph.diagnostics,
    extractionFailures: extracted.extractionFailures,
    treeReleaseFailures: extracted.treeReleaseFailures,
    classifyFailures: extracted.classifyFailures,
    unrepresentableFiles: discovered.unrepresentableFiles,
    undeclaredVocab: extracted.undeclaredVocab,
    lspWarnings: enrichment.warnings,
    lspAnsweredLanguages: enrichment.answeredLanguages,
    ...(enrichment.answers === undefined ? {} : { lspAnswers: enrichment.answers }),
    unreadLanguages: unreadLanguages(ir.components, discovered.files, discovered.unclaimedFiles),
    contentHashes: new Map(
      [...extracted.fileContents].map(([path, { content }]) => [path, sha256Hex(content)]),
    ),
  }
}

function moduleDirectives(directives: ReadonlyMap<string, readonly string[]>): ModuleDirectives[] {
  return [...directives]
    .map(([file, written]) => ({ file: file as RelativePath, directives: [...written] }))
    .sort(compareBy(({ file }) => file))
}

export type WriteCanonicalIROptions = SerializeOptions

export async function writeCanonicalIR(
  ir: IR,
  outputPath: string,
  options: WriteCanonicalIROptions = {},
): Promise<string> {
  const serialized = serializeCanonical(ir, options)
  await mkdir(dirname(outputPath), { recursive: true })
  await writeFile(outputPath, serialized, "utf8")
  return serialized
}

function assertWorkspaceRootAbsolute(root: string): void {
  if (!isAbsolute(root)) {
    throw new CoreError(
      `ScanInput.workspaceRoot must be an absolute path, got "${root}". A relative root would be resolved against process.cwd() and produce non-portable Symbol ids.`,
      { code: "scan-workspace-not-absolute", value: root },
    )
  }
}

const REGISTRY_METHOD_USES = {
  listFrameworkDetection: "reads for the frameworks plugins add to Component detection",
  assertDerivedByDeclared: "checks which plugin a classification is attributed to with",
} as const satisfies Partial<Record<keyof VocabRegistry, string>>

// A host pairing this core with an older registry would otherwise fail on the first lookup.
function assertRegistryCurrent(registry: VocabRegistry): void {
  for (const method of Object.keys(REGISTRY_METHOD_USES) as (keyof typeof REGISTRY_METHOD_USES)[]) {
    if (typeof registry[method] === "function") continue
    throw new CoreError(
      `The host's plugin registry has no ${method}, which this @aburi/core ${REGISTRY_METHOD_USES[method]}. Update @aburi/plugin-registry to the version released with this @aburi/core.`,
      { code: "scan-registry-outdated" },
    )
  }
}

/**
 * The router `scan` reads files by, once `languages` pass the checks `scan` makes of them before it
 * reads a file: each declares a languageId and a well-formed grammar revision, and no two claim one
 * extension.
 */
export function languageRouterFor(languages: readonly LanguagePlugin[]): LanguageRouter {
  assertLanguageIdsDeclared(languages)
  assertGrammarRevisionsWellFormed(languages)
  return buildLanguageRouter(languages)
}

/** The registry refuses such a manifest; a caller that skips it reaches `scan` with one. */
function assertLanguageIdsDeclared(languages: readonly LanguagePlugin[]): void {
  for (const { manifest } of languages) {
    const declared: unknown = manifest.languageId
    if (typeof declared === "string") continue
    const found =
      declared === undefined
        ? "declares no languageId"
        : `declares languageId ${JSON.stringify(declared)}, which is not a string`
    throw new CoreError(
      `Language plugin "${manifest.name}" ${found} in its manifest: the manifest names the <language> token its Symbol ids open with, e.g. "ts". If the plugin object sets languageId, move it into the manifest.`,
      { code: "scan-plugin-misconfigured", value: manifest.name },
    )
  }
}

/**
 * The registry checks only a declared revision, and holds a version to no suffix form, so a revision
 * recorded off the schema's form would leave the Document off its schema.
 */
function assertGrammarRevisionsWellFormed(languages: readonly LanguagePlugin[]): void {
  const form = `a grammar revision is "<grammar-package>@<MAJOR.MINOR.PATCH>", e.g. "tree-sitter-typescript@0.23.2"`
  for (const { manifest } of languages) {
    const declared: unknown = manifest.grammarRevision
    if (declared === undefined) {
      const recorded = recordedGrammarRevision(manifest)
      if (GRAMMAR_REVISION_PATTERN.test(recorded)) continue
      throw new CoreError(
        `Language plugin "${manifest.name}" declares no grammarRevision, so its revision would be "${recorded}", but ${form}. Declare the plugin's grammarRevision in its manifest.`,
        { code: "scan-plugin-misconfigured", value: manifest.name },
      )
    }
    if (typeof declared === "string" && GRAMMAR_REVISION_PATTERN.test(declared)) continue
    throw new CoreError(
      `Language plugin "${manifest.name}" declares grammarRevision ${JSON.stringify(declared)} in its manifest, but ${form}.`,
      { code: "scan-plugin-misconfigured", value: manifest.name },
    )
  }
}

function moduleFilesOf(paths: Iterable<string>, router: LanguageRouter): Map<string, Set<string>> {
  const routed = [...paths].flatMap((path) => {
    const language = router.route(path)?.manifest.languageId
    return language === undefined ? [] : [{ path, language }]
  })
  const byLanguage = groupBy(routed, (file) => file.language)
  return new Map(
    [...byLanguage].map(([language, files]) => [language, new Set(files.map((f) => f.path))]),
  )
}
