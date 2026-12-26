import { basename, resolve } from "node:path"
import type { LoadedConfig } from "@aburi/config"
import {
  describeThrown,
  type ExtractionCacheSettings,
  isComponentId,
  isPluginSetFault,
  isStrict,
  type LspAnswers,
  type OnServerProcess,
  pruneExtractionCache,
  type ScanProgress,
  type ScanResult,
  scan,
  type UndeclaredVocabOccurrence,
  writeCanonical,
} from "@aburi/core"
import {
  componentHeading,
  componentPageInputs,
  formatCallResolutionLine,
  type ProjectWorkspaceOptions,
  projectComponent,
  projectWorkspace,
} from "@aburi/markdown-projection"
import type {
  CallResolutionStats,
  ComponentId,
  Config,
  FrameworkPlugin,
  IR,
  LanguageId,
  Logger,
  ParseError,
} from "@aburi/types"
import {
  COMPONENTS_DIRNAME,
  extractionCacheDir,
  IR_JSON_FILENAME,
  resolveOutputDir,
  WORKSPACE_MD_FILENAME,
} from "../artifact-paths"
import type { OutputFormat } from "../cli-options"
import { CodeChangedError, codeChangedSinceLoaded, codeIdentity } from "../code-identity"
import { loadPinnedConfig, type PinnedConfig, pinConfig } from "../config-load"
import type { LogLevel } from "../env"
import { CliError, errorMessage, internalFault, ScanSetupError } from "../errors"
import { EXIT } from "../exit-codes"
import { readGeneratorInfo } from "../generator-info"
import { createLogger, type LogWrite, warningOnce } from "../logger"
import {
  createOutputDir,
  listOutputFiles,
  type OutputArtefact,
  type OutputCommand,
  removeOutputFile,
  removeOutputFileOpeningWith,
  writeOutputFile,
  writeOutputFileInChunks,
} from "../output-file"
import { parsePoolFor, requireWorkerCount } from "../parser-concurrency"
import { type LoadedPlugins, loadPlugins } from "../plugin-loader"
import {
  renderVocabDiscovered,
  summarizeUndeclaredVocab,
  VOCAB_DISCOVERED_FILENAME,
} from "../vocab-discovered"
import type { WarnFn } from "../warn"
import { resolveWorkspaceRoot } from "../workspace-root"
import { claimGraphView, graphViewsPassedOver, writeGraphView } from "./graph"
import {
  declaredComponents,
  packagesInNoComponent,
  pluginNamedFrameworks,
  resolveComponents,
  resolveManagers,
  resolveWorkspacePackages,
  unmatchedFrameworks,
} from "./scan-components"
import { findCoverageFault } from "./scan-coverage"
import { reportScanIncidents } from "./scan-incidents"
import type { ScanReport, StrayPluginOptions } from "./scan-report"

export interface ScanOptions {
  cwd?: string
  command?: OutputCommand
  configPath?: string
  pinnedConfig?: PinnedConfig
  pluginRefRoot?: string
  /** Handed to the scan as its `installedRoot`. */
  installedRoot?: string
  outputDir?: string
  /** Undefined writes what the config's `output.format` says, or both. */
  format?: OutputFormat
  /** Also write the graph view of the IR to `graph/` under the output directory. */
  graph?: boolean
  ignore?: readonly string[]
  respectGitignore?: boolean
  /** Undefined follows the config's `output.compact`. */
  compact?: boolean
  suppressTimestamp?: boolean
  strict?: boolean
  lsp?: boolean
  /** Languages the scan leaves out of LSP enrichment, handed to it as they are. */
  withoutLspFor?: readonly LanguageId[]
  /**
   * Set, to core's `noLspAnswers()` at first, to have language servers asked only about files whose answers an
   * earlier scan's report does not hold, or no longer holds for; the report holds the answers.
   */
  lspAnswers?: LspAnswers
  /** How many parser workers extract the files; undefined sizes the pool to the machine. */
  concurrency?: number
  /**
   * Where the extraction cache is kept: `null` keeps none, and undefined keeps it in
   * `cache/extraction` under the output directory.
   */
  cacheDirectory?: string | null
  /** The scans running at once, which share the machine's memory, and its processors by default. */
  scansAtOnce?: number
  logLevel?: LogLevel
  log?: LogWrite
  progress?: (progress: ScanProgress) => void
  /** Told of each language server's process as it starts and once it has ended. */
  onLspServerProcess?: OnServerProcess
  /**
   * Checked before the run loads its config, then by the core's scan, which rejects with its
   * reason once it is aborted.
   */
  signal?: AbortSignal
  /**
   * Refuse to scan when the code that extracts, this CLI's or a plugin's, changed on disk since
   * this process loaded it, or cannot be read to tell: workers would load the new code while this
   * thread runs the old.
   */
  refuseChangedCode?: boolean
  incidents?: {
    warn: WarnFn
    label?: string
    /**
     * The pluginOptions lines an earlier scan of the same command already said. Share one set only
     * across scans that read one config and load one plugin set.
     */
    said?: Set<string>
  }
}

export interface ScannedWorkspace {
  report: ScanReport
  ir: IR
  outputDir: string
  /** The config the scan read, with the overrides in its options. */
  config: Config
  contentHashes: ScanResult["contentHashes"]
}

export async function runScan(options: ScanOptions = {}): Promise<ScanReport> {
  return (await scanWorkspace(options)).report
}

/** {@link runScan}, handing back the IR it wrote, or would have written under `format: "md"`. */
export async function scanWorkspace(options: ScanOptions = {}): Promise<ScannedWorkspace> {
  options.signal?.throwIfAborted()
  requireWorkerCount(options.concurrency)
  const cwd = options.cwd ?? process.cwd()
  const workspaceRoot = await resolveWorkspaceRoot(cwd)

  const pinnedConfig = options.pinnedConfig ?? (await pinConfig(cwd, options.configPath))
  const pluginRefRoot = options.pluginRefRoot ?? workspaceRoot
  const { loaded, config, plugins } = await loadScanSetup(
    pinnedConfig,
    options,
    pluginRefRoot,
  ).catch((error: unknown) => {
    throw error instanceof CliError ? ScanSetupError.from(error) : error
  })
  if (options.refuseChangedCode === true) await refuseChangedCode(plugins.modules)

  const command = options.command ?? "scan"
  const outputDir = resolveOutputDir(cwd, options.outputDir, config.output?.dir)
  if (options.graph === true) await claimGraphView(command, outputDir)

  // Workspace detection and a language's import resolver read the same manifests, each its own way.
  const logger = warningOnce(
    createLogger({
      ...(options.logLevel === undefined ? {} : { minimum: options.logLevel }),
      ...(options.log === undefined ? {} : { write: options.log }),
    }),
  )
  const managers = await resolveManagers(config, workspaceRoot, plugins.languages, logger)
  const graphViews = graphViewsPassedOver(logger.warn)
  const { components, ignoredPublicApi } = await resolveComponents(
    config,
    workspaceRoot,
    plugins,
    managers,
    graphViews,
  )
  const {
    packages: workspacePackages,
    unreadManifests,
    rootsInNoComponent,
  } = await resolveWorkspacePackages(workspaceRoot, managers, components)
  const declared = declaredComponents(config) !== undefined
  const fellBackToSingleComponent = !declared && managers.workspaces.length === 0

  await createOutputDir(command, outputDir, cwd)
  const cacheDirectory =
    options.cacheDirectory === undefined ? extractionCacheDir(outputDir) : options.cacheDirectory
  const cache =
    cacheDirectory === null ? null : await extractionCache(cacheDirectory, plugins.modules, logger)
  let scanResult: ScanResult
  try {
    scanResult = await scan({
      workspaceRoot,
      ...(options.installedRoot === undefined ? {} : { installedRoot: options.installedRoot }),
      config,
      ...graphViews,
      languages: plugins.languages,
      frameworks: plugins.frameworks,
      effects: plugins.effects,
      registry: plugins.registry,
      workspaceManagers: managers.managers.map((manager) => ({
        tool: manager.tool,
        roots: [...manager.roots],
      })),
      components,
      workspacePackages,
      generator: await readGeneratorInfo(),
      logger,
      parsePool: parsePoolFor({
        requested: options.concurrency,
        scansAtOnce: options.scansAtOnce ?? 1,
        languages: plugins.languages,
        setup: { config, workspaceRoot, pluginRefRoot },
        logger,
      }),
      ...(cache === null ? {} : { cache }),
      ...(options.withoutLspFor === undefined ? {} : { withoutLspFor: options.withoutLspFor }),
      ...(options.lspAnswers === undefined ? {} : { lspAnswers: options.lspAnswers }),
      ...(options.progress === undefined ? {} : { onProgress: options.progress }),
      ...(options.onLspServerProcess === undefined
        ? {}
        : { onLspServerProcess: options.onLspServerProcess }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
  } catch (error) {
    if (isPluginSetFault(error)) {
      throw new CliError(describeThrown(error), "plugin-error", { cause: error })
    }
    throw error
  }
  if (cache !== null) await pruneCache(cache.directory, logger)

  const format = options.format ?? config.output?.format ?? "both"
  const irPath =
    format === "md"
      ? null
      : await writeIR(command, outputDir, scanResult.ir, {
          compact: options.compact ?? config.output?.compact ?? false,
        })
  const undeclaredVocab = summarizeUndeclaredVocab(requireUndeclaredVocab(scanResult))
  const withdrawnByParse = new Set(
    scanResult.skipped.filter((file) => file.reason === "parse-failed").map((file) => file.path),
  )
  const parseErrorFiles = scanResult.parseErrors
    .filter((record) => !withdrawnByParse.has(record.file))
    .map((record) => ({ path: record.file, detail: describeParseErrors(record.errors) }))
  const coverageFault = findCoverageFault(
    scanResult.ir.stats.totalFiles,
    scanResult.ir.stats.parsedFiles,
    scanResult.skipped,
    config.minParsedFileRatio,
  )

  const loadedPlugins = plugins.registry.listPlugins().map((plugin) => plugin.name)
  const report: ScanReport = {
    irPath,
    workspaceMdPath: null,
    componentMdPaths: [],
    graphPath: null,
    totalFiles: scanResult.ir.stats.totalFiles,
    parsedFiles: scanResult.ir.stats.parsedFiles,
    keptSymbols: scanResult.ir.stats.keptSymbols,
    droppedSymbols: scanResult.ir.stats.droppedSymbols,
    parseErrorFiles,
    parseErrorCount: parseErrorFiles.length,
    parseFailureCount: withdrawnByParse.size,
    timeoutCount: scanResult.timeoutEvents.length,
    skipped: scanResult.skipped.map(({ path, reason, detail }) =>
      detail === undefined ? { path, reason } : { path, reason, detail },
    ),
    extractionFailures: scanResult.extractionFailures.map((failure) => ({ ...failure })),
    treeReleaseFailures: scanResult.treeReleaseFailures.map((failure) => ({ ...failure })),
    classifyFailures: scanResult.classifyFailures.map((failure) => ({ ...failure })),
    lspEnrichment: scanResult.ir.stats.lspEnrichment,
    lspWarnings: [...scanResult.lspWarnings],
    lspAnsweredLanguages: [...scanResult.lspAnsweredLanguages],
    ...(scanResult.lspAnswers === undefined ? {} : { lspAnswers: scanResult.lspAnswers }),
    unreadLanguages: scanResult.unreadLanguages,
    callResolutionLine: formatCallResolutionLine(requireCallResolution(scanResult.ir)),
    unresolvedCalls: scanResult.unresolvedCalls,
    configSource: loaded.source,
    configPinnedByCaller: options.pinnedConfig !== undefined,
    workspaceRoot,
    coverageFault,
    unrepresentableFiles: scanResult.unrepresentableFiles.map((file) => ({ ...file })),
    undeclaredVocab,
    vocabDiscoveredPath: null,
    unresolvedDeclarations: managers.unresolved,
    unnameableRoots: managers.unnameableRoots,
    fellBackToSingleComponent,
    pluginNamedFrameworks: pluginNamedFrameworks(config, plugins.registry),
    unmatchedFrameworks: unmatchedFrameworks(config, plugins),
    ignoredPublicApi,
    unreadPackageManifests: unreadManifests,
    // Detection makes a Component of every package it finds, so only a declared list leaves one out.
    packagesInNoComponent: declared
      ? packagesInNoComponent(scanResult.ir.symbols, rootsInNoComponent)
      : [],
    loadedPlugins,
    strayPluginOptions: strayPluginOptions(config, loadedPlugins, loaded.syntheticPlugins),
    codeIdentity: cache?.identity ?? null,
    exitCode:
      scanResult.extractionFailures.length > 0 ||
      coverageFault !== null ||
      scanResult.unrepresentableFiles.length > 0 ||
      managers.unnameableRoots.length > 0
        ? EXIT.GATE
        : EXIT.SUCCESS,
  }
  try {
    if (format !== "json") {
      report.workspaceMdPath = await writeWorkspaceMd(command, outputDir, scanResult.ir, {
        suppressTimestamp: options.suppressTimestamp ?? false,
        mermaid: config.output?.mermaid ?? true,
      })
      report.componentMdPaths = await writeComponentMds(command, outputDir, scanResult.ir)
    }
    if (options.graph === true) {
      report.graphPath = await writeGraphView(
        command,
        outputDir,
        { ir: scanResult.ir, diff: null },
        (message) => logger.warn(message),
      )
    }
    if (command === "scan" || command === "watch") {
      report.vocabDiscoveredPath = await updateVocabRecord(
        command,
        outputDir,
        isStrict(config) ? null : renderVocabDiscovered(undeclaredVocab, discoveredAt(options)),
        logger,
      )
      if (format === "md") await removeUnwritten(logger, irOutput(command, outputDir))
      if (format === "json") await removeUnwritten(logger, workspaceMdOutput(command, outputDir))
      await removeComponentMdsExcept(command, outputDir, report.componentMdPaths, logger)
    }
  } catch (error) {
    try {
      reportIncidents(report, options.incidents)
    } catch (sinkError) {
      // A throw from here would replace the error that ended the scan.
      logger.warn(`Failed to report the scan's incidents: ${errorMessage(sinkError)}`)
    }
    throw error
  }
  reportIncidents(report, options.incidents)
  return { report, ir: scanResult.ir, outputDir, config, contentHashes: scanResult.contentHashes }
}

async function refuseChangedCode(modules: ReadonlyMap<string, string | null>): Promise<void> {
  const files = [...modules.values()].filter((file) => file !== null)
  let changed: boolean
  try {
    changed = await codeChangedSinceLoaded(files)
  } catch (error) {
    throw new CliError(
      "The code that extracts the files could not be read to tell whether it changed since " +
        `aburi watch loaded it (${errorMessage(error)}), so this scan did not run. The next ` +
        "change scans again.",
      "runtime-error",
      { cause: error },
    )
  }
  if (changed) throw new CodeChangedError()
}

// Without the identity of the code that extracts, no entry can be told apart from one other code
// wrote, so the scan extracts every file rather than fail.
async function extractionCache(
  directory: string,
  modules: ReadonlyMap<string, string | null>,
  logger: Logger,
): Promise<ExtractionCacheSettings | null> {
  const files: string[] = []
  for (const [plugin, file] of modules) {
    if (file === null) {
      logger.debug(
        `scan: no extraction cache, as plugin ${plugin} was not loaded from a file whose code can be identified`,
      )
      return null
    }
    files.push(file)
  }
  try {
    return { directory, identity: await codeIdentity(files) }
  } catch (error) {
    logger.warn(
      `The extraction cache at ${directory} is not used: the code that extracts could not be read ` +
        `to identify it (${errorMessage(error)}), so every file is extracted.`,
    )
    return null
  }
}

// Pruning only bounds the cache's size, so a failure is no reason to fail the scan.
async function pruneCache(directory: string, logger: Logger): Promise<void> {
  try {
    const removed = await pruneExtractionCache(directory)
    if (removed > 0) logger.debug(`scan: removed ${removed} unused entries from ${directory}`)
  } catch (error) {
    logger.debug(
      `scan: could not prune the extraction cache at ${directory}: ${errorMessage(error)}`,
    )
  }
}

function reportIncidents(report: ScanReport, incidents: ScanOptions["incidents"]): void {
  if (incidents === undefined) return
  reportScanIncidents(report, incidents.warn, incidents.label ?? null, incidents.said)
}

function describeParseErrors(errors: readonly ParseError[]): string {
  const first = errors[0]
  if (first === undefined) return "parse errors reported without detail"
  const where = `${first.line}:${first.column} — ${first.message}`
  return errors.length === 1 ? where : `${errors.length} errors, first at ${where}`
}

export function strayPluginOptions(
  config: Config,
  loadedPlugins: readonly string[],
  hintPlugins: readonly FrameworkPlugin[],
): StrayPluginOptions[] {
  // A hint plugin provides one framework, the id its frameworkHints entry is named by.
  const hintEntries = new Map(
    hintPlugins.flatMap(({ manifest }) =>
      manifest.provides.frameworks.map((entry) => [manifest.name, entry] as const),
    ),
  )
  return Object.keys(config.pluginOptions ?? {}).flatMap((key): StrayPluginOptions[] => {
    const hintEntry = hintEntries.get(key)
    if (hintEntry !== undefined) return [{ key, hintEntry }]
    return loadedPlugins.includes(key) ? [] : [{ key, hintEntry: null }]
  })
}

function requireUndeclaredVocab(result: ScanResult): readonly UndeclaredVocabOccurrence[] {
  const occurrences: readonly UndeclaredVocabOccurrence[] | undefined = result.undeclaredVocab
  if (occurrences === undefined) {
    throw new CliError(
      "scan() returned no undeclaredVocab; @aburi/core is older than this @aburi/cli and does not report the vocabulary a scan with strict off kept.",
      "runtime-error",
    )
  }
  return occurrences
}

function requireCallResolution(ir: IR): CallResolutionStats {
  const stats = ir.stats.callResolution
  if (stats === undefined) {
    throw new CliError(
      "scan() returned an IR without stats.callResolution; @aburi/core stopped emitting the call-resolution census.",
      "runtime-error",
    )
  }
  return stats
}

/**
 * The config `pinned` names, with the overrides in `options`, and the plugins it lists, loaded from
 * `pluginRefRoot`: what a scan reads before it reads its workspace, and fails on as it fails.
 */
export async function loadScanSetup(
  pinned: PinnedConfig,
  options: ScanOptions,
  pluginRefRoot: string,
): Promise<{ loaded: LoadedConfig; config: Config; plugins: LoadedPlugins }> {
  const loaded = await loadPinnedConfig(pinned)
  const config = mergeCliOverrides(loaded.config, options)
  const plugins = await loadPlugins({
    config,
    workspaceRoot: pluginRefRoot,
    pluginRefRoot,
    syntheticPlugins: loaded.syntheticPlugins,
  })
  requireLanguagePlugin(plugins.languages.length, loaded.source)
  return { loaded, config, plugins }
}

export function requireLanguagePlugin(count: number, configSource: string | null): void {
  if (count > 0) return
  const [where, remedy] =
    configSource === null
      ? ["no config was found", "Run `aburi init` to write a config that names one."]
      : [
          `config: ${configSource}`,
          `Add one to "languages" in ${basename(configSource)}, e.g. "lang-typescript".`,
        ]
  throw new CliError(
    `No language plugin is configured (${where}), so no source file can be parsed. ${remedy}`,
    "config-error",
  )
}

function mergeCliOverrides(config: Partial<Config>, options: ScanOptions): Config {
  const merged: Partial<Config> = { ...config }
  if (options.ignore !== undefined && options.ignore.length > 0) {
    merged.ignore = [...(merged.ignore ?? []), ...options.ignore]
  }
  if (options.respectGitignore !== undefined) merged.respectGitignore = options.respectGitignore
  if (options.strict !== undefined) merged.strict = options.strict
  if (options.lsp !== undefined) {
    merged.lsp = { ...(merged.lsp ?? {}), enabled: options.lsp }
  }
  return merged as Config
}

function irOutput(command: OutputCommand, outputDir: string): OutputArtefact {
  return { command, artefact: "the IR", path: resolve(outputDir, IR_JSON_FILENAME) }
}

function workspaceMdOutput(command: OutputCommand, outputDir: string): OutputArtefact {
  return {
    command,
    artefact: "the workspace Markdown",
    path: resolve(outputDir, WORKSPACE_MD_FILENAME),
  }
}

function componentMdOutput(
  command: OutputCommand,
  outputDir: string,
  id: ComponentId,
): OutputArtefact {
  return {
    command,
    artefact: `the Markdown for component "${id}"`,
    path: resolve(outputDir, COMPONENTS_DIRNAME, `${id}.md`),
  }
}

async function writeIR(
  command: OutputCommand,
  outputDir: string,
  ir: IR,
  options: { readonly compact: boolean },
): Promise<string> {
  const output = irOutput(command, outputDir)
  const format = options.compact ? "compact" : "pretty"
  try {
    await writeOutputFileInChunks(output, (write) => writeCanonical(ir, write, { format }))
  } catch (error) {
    if (error instanceof CliError) throw error
    throw new CliError(
      `Failed to serialize the IR for ${output.path}: ${errorMessage(error)}`,
      "config-error",
      { cause: error },
    )
  }
  return output.path
}

async function writeWorkspaceMd(
  command: OutputCommand,
  outputDir: string,
  ir: IR,
  options: ProjectWorkspaceOptions,
): Promise<string> {
  const output = workspaceMdOutput(command, outputDir)
  const md = renderPage(output.artefact, () => projectWorkspace(ir, options))
  await writeOutputFile(output, md)
  return output.path
}

async function writeComponentMds(
  command: OutputCommand,
  outputDir: string,
  ir: IR,
): Promise<string[]> {
  const written: string[] = []
  for (const input of componentPageInputs(ir)) {
    const output = componentMdOutput(command, outputDir, input.component.id)
    const md = renderPage(output.artefact, () => projectComponent(input))
    await writeOutputFile(output, md)
    written.push(output.path)
  }
  return written
}

async function removeComponentMdsExcept(
  command: OutputCommand,
  outputDir: string,
  written: readonly string[],
  logger: Logger,
): Promise<void> {
  const kept = new Set(written)
  const directory = {
    command,
    artefact: "the components directory",
    path: resolve(outputDir, COMPONENTS_DIRNAME),
  }
  for (const name of await listOutputFiles(directory)) {
    const id = name.endsWith(".md") ? name.slice(0, -".md".length) : ""
    if (!isComponentId(id)) continue
    const page = componentMdOutput(command, outputDir, id)
    if (!kept.has(page.path)) await removeUnwritten(logger, page, componentHeading(id))
  }
}

async function removeUnwritten(
  logger: Logger,
  output: OutputArtefact,
  firstLine?: string,
): Promise<void> {
  const removed =
    firstLine === undefined
      ? await removeOutputFile(output)
      : await removeOutputFileOpeningWith(output, firstLine)
  if (removed) logger.info(`Removed ${output.artefact} at ${output.path}`)
}

function renderPage(artefact: string, render: () => string): string {
  try {
    return render()
  } catch (error) {
    throw internalFault(` while rendering ${artefact}`, errorMessage(error), error)
  }
}

async function updateVocabRecord(
  command: OutputCommand,
  outputDir: string,
  contents: string | null,
  logger: Logger,
): Promise<string | null> {
  const record = {
    command,
    artefact: "the discovered-vocabulary record",
    path: resolve(outputDir, VOCAB_DISCOVERED_FILENAME),
  }
  if (contents === null) {
    await removeUnwritten(logger, record)
    return null
  }
  await writeOutputFile(record, contents)
  return record.path
}

function discoveredAt(options: ScanOptions): string | null {
  return options.suppressTimestamp === true ? null : new Date().toISOString()
}
