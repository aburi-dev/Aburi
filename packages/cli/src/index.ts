export type { CommandSearch } from "@aburi/core"
export {
  ANNOTATIONS_JSON_FILENAME,
  CACHE_DIRNAME,
  COMPONENTS_DIRNAME,
  DEFAULT_OUTPUT_DIRNAME,
  DIFF_FULL_MD_FILENAME,
  DIFF_JSON_FILENAME,
  DIFF_MD_FILENAME,
  extractionCacheDir,
  GRAPH_DIRNAME,
  IR_JSON_FILENAME,
  OUTPUT_DIR_GITIGNORE,
  resolveOutputDir,
  WORKSPACE_MD_FILENAME,
} from "./artifact-paths"
export {
  classifyDiffError,
  type DiffOptions,
  type DiffReport,
  runDiff,
} from "./commands/diff"
export type { DiffProgress, DiffSide } from "./commands/diff-revisions"
export {
  type DoctorCheck,
  type DoctorOptions,
  type DoctorOutcome,
  type DoctorResult,
  type DoctorStatus,
  runDoctor,
} from "./commands/doctor"
export {
  type CoverageDoubt,
  type ExplainOptions,
  type ExplainOutcome,
  runExplain,
} from "./commands/explain"
export {
  type DetectedLanguageServer,
  type InitOptions,
  type InitReport,
  runInit,
} from "./commands/init"
export { runScan, type ScanOptions } from "./commands/scan"
export { reportScanIncidents } from "./commands/scan-incidents"
export type {
  CoverageFault,
  PluginNamedFramework,
  ScanReport,
  StrayPluginOptions,
} from "./commands/scan-report"
export { runServe, type ServeOptions } from "./commands/serve"
export {
  runVocab,
  type VocabEffect,
  type VocabExtKind,
  type VocabFramework,
  type VocabOptions,
  type VocabOutcome,
  type VocabOwner,
  type VocabPlugin,
  type VocabPrefix,
  type VocabQuery,
  type Vocabulary,
  type VocabularyKind,
} from "./commands/vocab"
export {
  DEFAULT_WATCH_DELAY_MS,
  runWatch,
  type WatchedDiff,
  type WatchedScan,
  type WatchOptions,
  type WatchProgress,
} from "./commands/watch"
export {
  classifyConfigError,
  loadPinnedConfig,
  type PinnedConfig,
  pinConfig,
} from "./config-load"
export { resolveConfigPath } from "./config-path"
export { type AburiEnv, type LogLevel, readEnv } from "./env"
export { CliError, type CliErrorCode } from "./errors"
export { EXIT, type ExitCode } from "./exit-codes"
export {
  type ChangeScope,
  type ClauseOutcome,
  type ComparedDocuments,
  changeScope,
  EVERY_CHANGE,
  evaluateClause,
  evaluateFailOn,
  type FailOnClause,
  type FailOnDeltaAxis,
  type FailOnEffectToken,
  FailOnParseError,
  type FailOnRequestToken,
  type FailOnScope,
  type FailOnStatusToken,
  type FailOnToken,
  formatTriggered as formatFailOnMessage,
  formatTriggered,
  parseFailOn,
  type TrippedClause,
} from "./fail-on"
export type { GitRunner, GitRunOptions } from "./git/runner"
export { readIR } from "./ir-io"
export type { LogWrite } from "./logger"
export {
  type LoadedPlugins,
  type LoadPluginsOptions,
  loadPlugins,
  type PluginField,
  type PluginListing,
} from "./plugin-loader"
export { type RunCliOptions, runCli } from "./run"
export {
  type DiscoveredVocabItem,
  VOCAB_DISCOVERED_FILENAME,
} from "./vocab-discovered"
export type { WarnFn } from "./warn"
export { type DirectoryFault, directoryFault } from "./working-directory"
