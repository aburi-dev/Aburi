export { AsyncMemo } from "./async-memo"
export {
  type DeclaredReceiverTypes,
  makeCallSiteKey,
  makeSymbolCallKey,
  receiverHead,
  type ThisBindingSites,
} from "./call-site"
export {
  type CallEdge,
  type ResolveCallGraphInput,
  type ResolveCallGraphResult,
  reconstructCallEdgesFromIR,
  resolveCallGraph,
} from "./callgraph"
export { isRelativeSpecifier } from "./callgraph-specifier"
export { type SerializeOptions, serializeCanonical, writeCanonical } from "./canonical"
export { describeCodePoints, stripUtf8Bom } from "./codepoints"
export { countBy, groupBy } from "./collections"
export {
  type DetectComponentsOptions,
  type DetectComponentsResult,
  detectComponents,
  detectDependencyNames,
  type IgnoredPublicApi,
} from "./component"
export {
  type LanguageCensusOptions,
  type LanguageFileCount,
  languagesInNoComponent,
} from "./component-languages"
export {
  CORE_IMPLIED_FRAMEWORKS,
  DETECTED_FRAMEWORKS,
  type FrameworkDetectionTable,
  frameworkDetectionTable,
  frameworksSignalledBy,
  type IgnoredPublicApiReason,
  NPM_MANIFEST,
  packageName,
  readWorkspacePackages,
  type WorkspacePackage,
} from "./component-manifest"
export { CORE_EFFECTS, type CoreEffect, type CoreEffectId, isCoreEffectId } from "./core-effects"
export { type Descent, descend, resultOf } from "./descent"
export { routePattern, UNKNOWN_HTTP_PREFIX } from "./endpoints/endpoint-path"
export {
  type MatchEndpointsInput,
  type MatchEndpointsResult,
  matchEndpoints,
  type RequestEdge,
  reconstructRequestEdgesFromIR,
} from "./endpoints/endpoints"
export {
  type RoutePathSegment,
  type RoutePatternOptions,
  routePathOfPattern,
  routePathsOfPattern,
  routePathsOfSegments,
} from "./endpoints/route-pattern"
export {
  CoreError,
  type CoreErrorCode,
  type CoreErrorDetail,
  type IntegrityViolation,
} from "./errors"
export {
  type ExportEvidence,
  exportNames,
  moduleExportNames,
  pathWithinExports,
} from "./export-names"
export { type ClassifiedFile, oncePerFile, oncePerModule } from "./file-reading"
export {
  apiFingerprint,
  type ComputeFingerprintInput,
  canonicalLocalEffect,
  canonicalLogicRule,
  computeSymbolFingerprint,
  FP_HEX_LENGTH,
  hashCanonicalObject,
  hashRawString,
  type LogicEffect,
  type LogicRequest,
  type LogicRule,
  lastQnameSegment,
  logicFingerprint,
  logicNamesNothing,
  logicShapeFingerprint,
  normalizeFingerprintString,
  normalizeShape,
  shapeFingerprint,
  syntaxFingerprint,
  ZERO_FINGERPRINT,
} from "./fingerprint"
export {
  callsRunBy,
  namesBoundIn,
  namesDeclaredBy,
  statementsRunBy,
  valuesReturnedBy,
} from "./function-scope"
export { type HandlerShapeOptions, isHandlerShaped } from "./handler-shape"
export {
  DEFAULT_EXPORT_QNAME,
  type GrammarViolation,
  isComponentId,
  isDefaultExportQname,
  isLanguageId,
  isQnameSegment,
  isQualifiedName,
  isSymbolId,
  type MemberSeparator,
  MODULE_SCOPE_QNAME,
  makeComponentId,
  makeLanguageId,
  makeMemberQname,
  makeNestedQname,
  makeSymbolId,
  makeTopLevelQname,
  memberSeparator,
  posixSpellingViolation,
  posixWorkspaceRelativeViolation,
  type SegmentOptions,
  type SymbolIdParts,
  symbolIdFile,
  symbolIdParts,
  symbolIdSeparatorSite,
  toDocumentPath,
  toPosixRelative,
  trySymbolId,
  type UnnameableSite,
  unnameableSite,
} from "./id"
export {
  DEFAULT_EXPORT_NAME,
  type DecoratorReference,
  decoratorReference,
  EXPORT_ASSIGNMENT_NAME,
  type ImportBinding,
  importBindsLocal,
  splitAliasedImportName,
} from "./import-edge"
export { assertIRIntegrity, checkIRIntegrity } from "./integrity"
export { checkDocumentShape, DOCUMENT_SUBJECT } from "./integrity-shape"
export { languageOfExtension } from "./language-extensions"
export { type LoadedModule, loadedModule } from "./loaded-module"
export {
  type CommandSearch,
  commandSearchOf,
  type EnrichmentInput,
  type EnrichmentResult,
  enrichWithLsp,
  findCommand,
  isLspFailure,
  type LspAnswers,
  type LspClient,
  type LspError,
  type LspFailure,
  type LspHintUsage,
  type LspProducerStats,
  type LspServerProbe,
  type LspServerProcess,
  type LspTimeout,
  noLspAnswers,
  type OnServerProcess,
  probeLspServer,
  type ReceiverHint,
  type ServerFactory,
  serverCommandSearch,
  withHintUsage,
} from "./lsp"
export {
  curriedArguments,
  heldValue,
  isInlineFunction,
  middlewareNames,
  optionsName,
  type Wrapping,
  wrapperName,
  wrappingOf,
  wrappingOfDeclared,
} from "./middleware-names"
export { canonicalNumber } from "./number-literal"
export { compareBy, compareCodeUnit, compareShapeMembers, stringArraysEqual } from "./order"
export { packageDirectory, projectRoot } from "./project-root"
export {
  type PropagateInput,
  type PropagateResult,
  type PropagationStats,
  propagateEffects,
} from "./propagate"
export { propertyKeyName } from "./property-key"
export { type PublicFiles, publicFilesOf } from "./public-api"
export { referenceCalls } from "./reference-calls"
export {
  type ConditionRuleType,
  type ExpressionRuleType,
  type LoopKind,
  makeRule,
  type RuleSite,
  ruleViolation,
} from "./rule"
export { normalizeRuleStrings, normalizeRuleText, RULE_TEXT_LIMIT } from "./rule-text"
export {
  buildComponentAttribution,
  type ComponentAttribution,
} from "./scan/attribute"
export type { ClassifyFailure } from "./scan/classify-calls"
export { isRuledOut, recordedFrameworks } from "./scan/classify-symbol"
export {
  type CollidingFile,
  DEFAULT_MAX_FILE_SIZE_BYTES,
  type DiscoveredFile,
  type DiscoverOptions,
  type DiscoverResult,
  discoverFiles,
  type SkippedFile,
  type UnclaimedFile,
  type UnnameableFile,
  type UnrepresentableFile,
} from "./scan/discover"
export { decideSymbolDrop } from "./scan/drop-b"
export {
  buildDropCFilter,
  DropCFilter,
  type DropCFilterInput,
} from "./scan/drop-c"
export {
  createFileExtractor,
  type ExtractionJob,
  type ExtractionPlugins,
  type FileExtraction,
  type FileExtractor,
  type FileOutcome,
} from "./scan/extract-file"
export type { ParsePool, ParsePoolFactory } from "./scan/extract-files"
export {
  type ExtractionCacheSettings,
  type PruneOptions,
  pruneExtractionCache,
} from "./scan/extraction-cache"
export type { ExtractionEvent, ExtractionLogLevel } from "./scan/extraction-events"
export { describeJsonType, describeThrown, errorCode, isPluginSetFault } from "./scan/faults"
export {
  type LanguageFileDrops,
  languageDropMatcher,
  languageFileDrops,
} from "./scan/language-drops"
export { initializePlugins, type PluginCleanup } from "./scan/lifecycle"
export { frameworksRecordedAt } from "./scan/packages"
export {
  type EffectPluginFaults,
  type ExtractedFile,
  type FilePipelineInput,
  type FilePipelineResult,
  type ParseFailedFile,
  type ParseTimeoutFile,
  runFilePipeline,
  type TreeReleaseFailure,
} from "./scan/pipeline"
export {
  buildLanguageRouter,
  LanguageRouter,
} from "./scan/route"
export {
  languageRouterFor,
  type ParseErrorRecord,
  type ScanInput,
  type ScanProgress,
  type ScanResult,
  scan,
  writeCanonicalIR,
} from "./scan/scan"
export { DEFAULT_TEST_FILES, testFilePredicate } from "./scan/test-files"
export {
  CLASSIFY_TIMEOUT_MAX_MS,
  CLASSIFY_TIMEOUT_MIN_MS,
  type ClassifyTimeoutEvent,
  type ClassifyWithTimeoutOptions,
  classifyWithTimeout,
  DEFAULT_CLASSIFY_TIMEOUT_MS,
  DEFAULT_PARSE_TIMEOUT_MS,
  dropsCallWithTimeout,
  EFFECT_PLUGIN_CALL_METHODS,
  type EffectPluginCallMethod,
  PARSE_TIMEOUT_MIN_MS,
  type ParseDeadline,
  type ParseTimeoutEvent,
  startParseDeadline,
} from "./scan/timeout"
export type { UnreadLanguage } from "./scan/unread-languages"
export { isStrict, type UndeclaredVocabOccurrence, VocabCheck } from "./scan/vocab"
export type { PassesOverDirectory } from "./scan/walk"
export {
  type WorkspaceFilter,
  type WorkspaceFilterOptions,
  workspaceFilter,
} from "./scan/workspace-filter"
export {
  type DecodedLiteral,
  decodeEscapeSequence,
  decodeStringLiteral,
  decodeStringLiteralOrRaw,
  isStringValue,
  readStaticString,
  readTemplatePieces,
} from "./string-literal"
export {
  anyCallCalleeMatches,
  asSyntaxNode,
  type CalleeName,
  calledNode,
  calleeLeaf,
  calleeName,
  calleeText,
  chainCalls,
  declaratorValue,
  declaredFunction,
  findFirstDescendantOfType,
  findNamedChildOfType,
  moduleRoot,
  parentNode,
  prefixBoundToCallee,
  prefixOperand,
  type ReceiverChain,
  type ReceiverChainWalk,
  receiverChain,
  type SyntaxNode,
  statementCall,
  syntaxTreeRoot,
  TYPED_CALLEE_PREFIX_TYPES,
  topLevelValue,
  unwrapValue,
  VALUE_WRAPPER_TYPES,
  walkNodes,
  walkReceiverChain,
  writtenChildren,
} from "./syntax-node"
export { namesTypeAlone } from "./type-kinds"
export { computeWeaklyConnectedComponents } from "./wcc"
export {
  type DetectManagersOptions,
  type DetectManagersResult,
  detectJsPackageManagerTool,
  detectManagers,
  type FindWorkspaceManifestsOptions,
  findWorkspaceManifests,
  type ResolveMemberPatternsOptions,
  resolveMemberPatterns,
  type UnnameableRoot,
  type UnresolvedDeclaration,
  type WorkspaceCandidate,
  type WorkspaceDetectingPlugin,
} from "./workspace"
export {
  type DetectWorkspaceRootOptions,
  detectWorkspaceRoot,
  type GitWorkTree,
} from "./workspace-root"
