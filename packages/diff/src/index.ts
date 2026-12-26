export { changedSourceReader, type SourceText } from "./changed-source"
export {
  type DependencySideView,
  dependencySideView,
  diffComponents,
  diffDependencies,
  type PublicNamesOf,
  type RenameDirections,
  renameDirections,
} from "./components"
export {
  computeSymbolDelta,
  DEFAULT_LINE_FUZZ,
  type DeltaOptions,
  MAX_LINE_FUZZ,
  MIN_LINE_FUZZ,
} from "./delta"
export {
  buildDiff,
  type DiffInput,
  writeCanonicalDiff,
} from "./diff"
export { type EndpointServer, type EndpointServers, endpointServers } from "./endpoint-servers"
export {
  DiffError,
  type DiffErrorCode,
  type DiffErrorDetail,
} from "./errors"
export {
  type GitRenameMap,
  matchStageDroppedWeak,
  matchStageGitRename,
  matchStageId,
  matchStageLogicFingerprint,
  matchStageNameSignature,
  matchStageServedRoutes,
  NAME_SIGNATURE_CANDIDATE_LIMIT,
  type NameSignatureOptions,
  nameSignatureThreshold,
  type SymbolPair,
} from "./match"
export type { Ratio } from "./ratio"
export {
  type ChangedRoutes,
  type ComparedRoutes,
  changedRoutes,
  headsByBaseId,
  type RemovedRoute,
  removedRoutes,
} from "./route-changes"
export type { RouteShift } from "./routes"
export { signatureSimilarity } from "./signature"
export {
  jaccard,
  jaccardTokens,
  memberSimilarity,
  nameEvidence,
  nameSimilarity,
  ownersAreCompatible,
  tokenizeName,
} from "./similarity"
export {
  assertSliceRecordInvariant,
  computeSlices,
  type SliceInput,
  type SliceRecordViolation,
  type SliceViolationKind,
  sliceAnchor,
  sliceRecordViolation,
} from "./slice"
export {
  classifyStatus,
  type DropDirection,
  dropDirection,
  type SymbolStatus,
} from "./status"
