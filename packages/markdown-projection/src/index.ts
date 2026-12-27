export { formatCallResolutionLine } from "./call-resolution"
export {
  componentHeading,
  componentPageInputs,
  type ProjectComponentInput,
  projectComponent,
  renderSymbolBlock,
  type SymbolBlockOptions,
} from "./component"
export {
  type ProjectDiffAnnotationsOptions,
  type ProjectDiffOptions,
  projectDiff,
  projectDiffAnnotations,
  projectDiffSummaryLine,
  projectSliceTitles,
} from "./diff"
export type { CallGraph } from "./diff/impact"
export type { SourceLocation, SourceUrl } from "./diff/locations"
export { diffSideName } from "./diff/side-name"
export { projectSymbolChanges, type SymbolChangeProjection } from "./diff/symbol-change"
export { type ProjectSymbolExplainContext, projectSymbolExplain } from "./explain"
export {
  type DroppedToggledBreakdown,
  evaluateFailOn,
  FAIL_ON_STATUSES,
  type FailOnClause,
  type FailOnComparator,
  type FailOnStatus,
  formatFailOnClause,
  formatFailOnTriggered,
} from "./fail-on"
export {
  callRow,
  codeFragment,
  compareStrings,
  confidenceBadge,
  type DecoratorLists,
  decoratorRows,
  droppedFoldout,
  EMPTY_VALUE,
  effectRow,
  endpointWords,
  fencedBlock,
  fingerprintLine,
  fitsInline,
  INLINE_CODE_MAX_LENGTH,
  inlineCode,
  isSymbolIdEndpoint,
  orderFilesAscending,
  orderSymbolsWithinFile,
  ownEffectIds,
  ProjectionInvariantError,
  type Revision,
  renderDecoratorList,
  requireDropReason,
  ruleRow,
  signatureLine,
  splitDecorators,
  symbolHeading,
  symbolTitle,
  tableCell,
  tableHeader,
  tableRow,
} from "./format"
export {
  assignSymbolFilenames,
  collisionSuffix,
  sanitizeSymbolId,
  withCollisionSuffix,
} from "./sanitize"
export {
  EFFECT_SURFACE_TOP_N,
  MERMAID_NODE_LIMIT,
  type ProjectWorkspaceOptions,
  projectWorkspace,
} from "./workspace"
