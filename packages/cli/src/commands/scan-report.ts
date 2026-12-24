import type {
  ClassifyFailure,
  IgnoredPublicApi,
  LspAnswers,
  SkippedFile,
  TreeReleaseFailure,
  UnnameableRoot,
  UnreadLanguage,
  UnrepresentableFile,
  UnresolvedDeclaration,
} from "@aburi/core"
import type { LanguageId, LspEnrichmentStats, UnresolvedCallDiagnostic } from "@aburi/types"
import type { ExitCode } from "../exit-codes"
import type { DiscoveredVocabItem } from "../vocab-discovered"

export type CoverageFault =
  | { kind: "nothing-discovered" }
  | {
      kind: "nothing-parsed"
      totalFiles: number
      dominant: SkippedFile["reason"]
      dominantCount: number
    }
  | { kind: "below-floor"; parsedFiles: number; totalFiles: number; floor: number }

/** The manifest of a workspace package no Component holds, which could not be read. */
export interface UnreadPackageManifest {
  manifestPath: string
  reason: string
}

/** A workspace package none of the declared Components holds, and the Symbols the IR has from it. */
export interface PackageInNoComponent {
  root: string
  symbols: number
}

export interface PluginNamedFramework {
  component: string
  value: string
  frameworkIds: readonly string[]
}

export interface UnmatchedFramework {
  component: string
  value: string
  /** The loaded framework plugins, in config order, that classify none of the Component's files. */
  leftOut: readonly string[]
}

export interface StrayPluginOptions {
  key: string
  /** The `frameworkHints` entry whose plugin the key names; null when it names no loaded plugin. */
  hintEntry: string | null
}

export interface ScanReport {
  irPath: string | null
  workspaceMdPath: string | null
  componentMdPaths: string[]
  /** The page that opens the graph view, when the scan wrote one. */
  graphPath: string | null
  totalFiles: number
  parsedFiles: number
  keptSymbols: number
  droppedSymbols: number
  parseErrorFiles: readonly { path: string; detail: string }[]
  parseErrorCount: number
  parseFailureCount: number
  timeoutCount: number
  skipped: readonly { path: string; reason: SkippedFile["reason"]; detail?: string }[]
  extractionFailures: readonly { file: string; message: string; code?: string }[]
  treeReleaseFailures: readonly TreeReleaseFailure[]
  /**
   * Each effect plugin's throw, or answer of the wrong kind, from `classify` (read as its `null`) or
   * `dropsCall` (read as `false`), in file order.
   */
  classifyFailures: readonly ClassifyFailure[]
  lspEnrichment: LspEnrichmentStats | undefined
  lspWarnings: readonly string[]
  /** The languages a language server answered for, now or in kept answers, whether or not it was then lost. */
  lspAnsweredLanguages: readonly LanguageId[]
  /** For a later scan's option of the name, where this one was given it. */
  lspAnswers?: LspAnswers
  unreadLanguages: readonly UnreadLanguage[]
  callResolutionLine: string
  unresolvedCalls: readonly UnresolvedCallDiagnostic[]
  configSource: string | null
  configPinnedByCaller: boolean
  workspaceRoot: string
  coverageFault: CoverageFault | null
  unrepresentableFiles: readonly UnrepresentableFile[]
  undeclaredVocab: readonly DiscoveredVocabItem[]
  vocabDiscoveredPath: string | null
  unresolvedDeclarations: readonly UnresolvedDeclaration[]
  unnameableRoots: readonly UnnameableRoot[]
  fellBackToSingleComponent: boolean
  pluginNamedFrameworks: readonly PluginNamedFramework[]
  unmatchedFrameworks: readonly UnmatchedFramework[]
  ignoredPublicApi: readonly IgnoredPublicApi[]
  unreadPackageManifests: readonly UnreadPackageManifest[]
  packagesInNoComponent: readonly PackageInNoComponent[]
  loadedPlugins: readonly string[]
  strayPluginOptions: readonly StrayPluginOptions[]
  /** The code that extracted the files, as the extraction cache names it; null where none was kept. */
  codeIdentity: string | null
  exitCode: ExitCode
}
