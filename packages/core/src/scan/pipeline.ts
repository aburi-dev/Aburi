import type {
  BodyExtraction,
  Call,
  CallCandidate,
  CallSiteRef,
  Config,
  DeclinedCall,
  EffectPlugin,
  ExtractionContext,
  FileComponent,
  FilePackage,
  FrameworkClassifyContext,
  FrameworkFileContext,
  FrameworkPlugin,
  ImportEdge,
  ImportedValue,
  Symbol as IRSymbol,
  LanguagePlugin,
  Logger,
  OpaqueAstNode,
  ParsedTree,
  ParseError,
  RouteDeclaration,
  SourceFile,
  SymbolCandidate,
  SymbolKind,
  VocabRegistry,
  WalkContext,
} from "@aburi/types"
import { lastSegment } from "@aburi/types"
import {
  type CallSiteBinding,
  type ClassHeritageEntry,
  type DeclaredInterfacesEntry,
  type DeclaredReceiverType,
  type InjectionsEntry,
  isCallSiteRef,
  makeCallSiteKey,
  makeSymbolCallKey,
  type ProvidersEntry,
  type ReceiverCallEntry,
  type ReturnSource,
  type ReturnSourceEntry,
  type RouteDeclarationsEntry,
  readsReceiver,
  type ValueTypeEntry,
} from "../call-site"
import { declaresKind } from "../declared-kinds"
import type { RefusedDeclarationNote } from "../endpoints/declarations"
import { importsSeenBy, reexportsAny, reexportsAnyType } from "../import-edge"
import { assertIdLanguage, buildDroppedSymbol, buildKeptSymbol } from "./build-symbol"
import {
  type ClassifyCallsInput,
  type ClassifyFailure,
  callsOnChoices,
  classifyCalls,
  spelledOnLine,
} from "./classify-calls"
import {
  decideDropReason,
  frameworksFor,
  mergeFrameworkClassification,
  recordedFrameworks,
} from "./classify-symbol"
import { NO_COMPANIONS, openCompanions } from "./companions"
import type { DropCFilter } from "./drop-c"
import { describeJsonType, describeThrown } from "./faults"
import {
  type ImportOrigins,
  type ModuleDeclarations,
  moduleDeclarations,
  type ReceiverClasses,
  type ReceiverTypeDeclarations,
  type SpecifierPaths,
} from "./import-origins"
import {
  normalizeCandidates,
  normalizeDirectives,
  normalizeExportedNames,
  normalizeImportEdges,
  normalizeSeparatePackage,
  writtenRulesFault,
  writtenShape,
} from "./normalize"
import { type ClassifyTimeoutEvent, type ParseTimeoutEvent, startParseDeadline } from "./timeout"
import type { VocabCheck } from "./vocab"

interface FileOutcomeCommon {
  path: string
  parseErrors: readonly ParseError[]
}

interface ParsedFileOutcome extends FileOutcomeCommon {
  imports: readonly ImportEdge[]
  /** The package the file declares apart from its directory's (`ParseResult.separatePackage`). */
  separatePackage: string | null
  /** `ParseResult.exportedNames`, empty where the plugin gave none. */
  exportedNames: readonly string[]
}

/** What went wrong in the effect plugins on one file, which outlives whatever withdraws the file. */
export interface EffectPluginFaults {
  readonly timeoutEvents: readonly ClassifyTimeoutEvent[]
  readonly classifyFailures: readonly ClassifyFailure[]
}

export interface ExtractedFile extends ParsedFileOutcome, EffectPluginFaults {
  kind: "extracted"
  /** `ParseResult.directives`, each once and ascending, empty where the plugin gave none. */
  directives: readonly string[]
  symbols: IRSymbol[]
  dynamicCallSites: readonly string[]
  declinedCalls: readonly DeclinedCall[]
  thisBindings: readonly CallSiteBinding[]
  declaredReceiverTypes: readonly DeclaredReceiverType[]
  /** By `makeSymbolCallKey`: each call whose receiver's leading name one of the file's imports binds. */
  importedReceivers: readonly string[]
  /** Each class the file declares that extends a name, dropped or kept. */
  classHeritages: readonly ClassHeritageEntry[]
  /** Each class and interface the file declares that names an interface it is, dropped or kept. */
  declaredInterfaces: readonly DeclaredInterfacesEntry[]
  /** Each constructor the file declares that a framework says a container fills, dropped or kept. */
  injections: readonly InjectionsEntry[]
  /** Each module the file declares that a framework says registers with a container, dropped or kept. */
  providers: readonly ProvidersEntry[]
  /** Each Symbol the file declares that a framework says serves or mounts routes, dropped or kept. */
  routeDeclarations: readonly RouteDeclarationsEntry[]
  /** Each variable the file declares with a named type or constructs from a class, dropped or kept. */
  valueTypes: readonly ValueTypeEntry[]
  /** What a call of each function the file declares gives back, dropped or kept, where it says. */
  returnSources: readonly ReturnSourceEntry[]
  /** By `makeSymbolCallKey`: the call each call's receiver is the result of. */
  receiverCalls: readonly ReceiverCallEntry[]
  /** By `makeSymbolCallKey`: each call whose leading name no scope around it declares. */
  unboundHeads: readonly string[]
  /** By `makeSymbolCallKey`: each call whose leading name a scope nearer it than the module declares. */
  localHeads: readonly string[]
  /** By `makeSymbolCallKey`: each reference passed to a call whose result, a function, runs it. */
  wrappedReferences: readonly string[]
  /**
   * What the language maps the file's bare specifiers to, which call resolution and the Component
   * import edges probe.
   */
  specifierPaths: readonly SpecifierPaths[]
  /** What withdraws the file although nothing threw; its `symbols` are then empty. */
  fault: FileFault | null
}

export interface FileFault {
  code: string
  message: string
}

export interface ParseFailedFile extends ParsedFileOutcome {
  kind: "parse-failed"
}

export interface ParseTimeoutFile extends FileOutcomeCommon {
  kind: "parse-timeout"
  timeout: ParseTimeoutEvent
}

export type FilePipelineResult = ExtractedFile | ParseFailedFile | ParseTimeoutFile

export interface FilePipelineInput {
  file: SourceFile
  language: LanguagePlugin
  frameworks: readonly FrameworkPlugin[]
  effects: readonly EffectPlugin[]
  registry: VocabRegistry
  config: Config
  dropCFilter: DropCFilter
  component: FileComponent | null
  nearestPackage: FilePackage | null
  log: Logger
  treeReleaseFailures: TreeReleaseFailure[]
  timeoutEvents: ClassifyTimeoutEvent[]
  classifyFailures: ClassifyFailure[]
  /** Each route or request a plugin declared that the scan leaves out, with the plugin. */
  refusedDeclarations: RefusedDeclarationNote[]
  vocab: VocabCheck
  /** What other files are read through; without it, a framework plugin's companions read as none. */
  origins?: ImportOrigins
}

export interface TreeReleaseFailure {
  plugin: string
  file: string
  detail: string
}

export async function runFilePipeline(input: FilePipelineInput): Promise<FilePipelineResult> {
  const {
    file,
    language,
    frameworks,
    effects,
    registry,
    config,
    dropCFilter,
    component: placement,
    nearestPackage,
    log,
    timeoutEvents,
    classifyFailures,
    vocab,
  } = input
  const component = placement?.id ?? null

  const deadline = startParseDeadline(config.parseTimeoutMs)
  const abandonedFile = (): ParseTimeoutFile => ({
    kind: "parse-timeout",
    path: file.path,
    parseErrors,
    timeout: {
      file: file.path,
      budgetMs: deadline.budgetMs,
      elapsedMs: deadline.elapsedMs(),
    },
  })

  const parseResult = await language.parseFile(file)
  const parseErrors = parseResult.errors
  let companions = NO_COMPANIONS

  try {
    const normalizedImports = normalizeImportEdges(parseResult.imports, language.manifest.name)
    const writtenImports = Array.isArray(normalizedImports) ? normalizedImports : []
    const writtenPackage = normalizeSeparatePackage(
      parseResult.separatePackage,
      language.manifest.name,
    )
    const separatePackage = typeof writtenPackage === "object" ? null : writtenPackage
    const writtenNames = normalizeExportedNames(parseResult.exportedNames, language.manifest.name)
    const exportedNames = "code" in writtenNames ? [] : writtenNames
    const writtenDirectives = normalizeDirectives(parseResult.directives, language.manifest.name)
    const directives = "code" in writtenDirectives ? [] : writtenDirectives
    const faultedFile = (fault: FileFault): ExtractedFile => ({
      kind: "extracted",
      path: file.path,
      parseErrors,
      symbols: [],
      imports: writtenImports,
      separatePackage,
      exportedNames,
      directives,
      timeoutEvents,
      classifyFailures,
      dynamicCallSites: [],
      declinedCalls: [],
      thisBindings: [],
      declaredReceiverTypes: [],
      importedReceivers: [],
      classHeritages: [],
      declaredInterfaces: [],
      injections: [],
      providers: [],
      routeDeclarations: [],
      valueTypes: [],
      returnSources: [],
      receiverCalls: [],
      unboundHeads: [],
      localHeads: [],
      wrappedReferences: [],
      specifierPaths: [],
      fault,
    })
    if (!Array.isArray(normalizedImports)) return faultedFile(normalizedImports)
    if (writtenPackage !== null && typeof writtenPackage === "object") {
      return faultedFile(writtenPackage)
    }
    if ("code" in writtenNames) return faultedFile(writtenNames)
    if ("code" in writtenDirectives) return faultedFile(writtenDirectives)

    if (parseResult.tree === null || parseErrors.some((error) => error.recoverable === false)) {
      return {
        kind: "parse-failed",
        path: file.path,
        parseErrors,
        imports: writtenImports,
        separatePackage,
        exportedNames,
      }
    }

    if (deadline.expired()) return abandonedFile()

    const extractCtx: ExtractionContext = { file, registry, config }
    const candidates = normalizeCandidates(
      language.extractSymbols(parseResult.tree, extractCtx),
      language.manifest.name,
    )
    if (!Array.isArray(candidates)) {
      return faultedFile({
        code: candidates.code,
        message: `${candidates.message}. ctx.file.path holds this file's path already spelled for the Document, so this is a path the language plugin built`,
      })
    }
    if (deadline.expired()) return abandonedFile()

    const origins = input.origins
    // Which importer pays for a barrel's parse would depend on discovery order.
    const imports =
      origins === undefined || frameworks.length === 0
        ? writtenImports
        : await deadline.excluding(() => origins.attach(file, writtenImports, candidates))

    const classHeritages = candidates.flatMap(classHeritageOf)
    const declaredInterfaces = candidates.flatMap(declaredInterfacesOf)
    const valueTypes = candidates.flatMap(valueTypeOf)
    const returnSources = candidates.flatMap((candidate) => returnSourceOf(candidate, file.path))
    const symbols: IRSymbol[] = []
    const dynamicCallSites: string[] = []
    const declinedCalls: DeclinedCall[] = []
    const thisBindings: CallSiteBinding[] = []
    const declaredReceiverTypes: DeclaredReceiverType[] = []
    const importedReceivers: string[] = []
    const receiverCalls: ReceiverCallEntry[] = []
    const unboundHeads: string[] = []
    const localHeads: string[] = []
    const wrappedReferences: string[] = []
    const injections: InjectionsEntry[] = []
    const providers: ProvidersEntry[] = []
    const routeDeclarations: RouteDeclarationsEntry[] = []

    const fileCtx: FrameworkFileContext = {
      ...extractCtx,
      imports,
      component: placement,
      nearestPackage,
    }
    const recorded = recordedFrameworks(placement, nearestPackage)
    const classifying = frameworksFor(frameworks, recorded, registry)
    companions = await deadline.excluding(() => openCompanions(classifying, fileCtx, origins))
    const frameworkCtx: FrameworkClassifyContext = { ...fileCtx, companions: companions.files }
    // What a client imported from another file is reaches the effect plugins only, and only
    // through the edges they are handed: the Document and call resolution read the file's own.
    // Following an edge parses the module it leads to, so a file whose bodies make no call
    // follows none.
    let effectImports: readonly ImportEdge[] | null =
      origins === undefined || effects.length === 0 ? imports : null
    // Each statement's two readings of a name settled, for the effect plugins.
    let settledImports: readonly ImportEdge[] | null = null
    let classesByMethod: ReadonlyMap<string, readonly string[]> | null = null
    const readsValues = effects.some((plugin) => plugin.readsImportedValues === true)
    // Another file's calls may be made on a class this one declares, or on a name it exports.
    const declarations: ModuleDeclarations | null =
      origins === undefined || effects.length === 0 ? null : moduleDeclarations(candidates)
    if (declarations !== null) origins?.rememberDeclarations(file, declarations)

    for (const written of candidates) {
      if (deadline.expired()) return abandonedFile()

      const merged = mergeFrameworkClassification(
        written,
        classifying,
        frameworkCtx,
        language.manifest.name,
      )
      const { candidate, confidence, extKindBy, middleware } = merged
      if (merged.injections.length > 0) injections.push([candidate.id, merged.injections])
      if (merged.providers.length > 0) providers.push([candidate.id, merged.providers])
      input.refusedDeclarations.push(...merged.refusedRoutes)
      if (candidate.extKind !== null && extKindBy !== null) {
        vocab.extKind({
          value: candidate.extKind,
          plugin: extKindBy,
          file: file.path,
          line: null,
          symbol: candidate.id,
        })
      }
      if (merged.classification !== null) {
        const { plugin, derivedBy } = merged.classification
        vocab.derivedBy(derivedBy, { plugin, file: file.path, line: null, symbol: candidate.id })
      }
      assertIdLanguage(candidate.id, language.manifest)
      const dropReason = decideDropReason(candidate, language, classifying, frameworkCtx)
      const shape = writtenShape(
        language.describeShape?.(candidate, extractCtx),
        language.manifest.name,
        candidate.id,
      )
      if (shape !== null && "code" in shape) return faultedFile(shape)

      // A dropped Symbol's calls are never resolved, so nothing it names could be found.
      if (dropReason === null && merged.routes.length > 0) {
        routeDeclarations.push([candidate.id, merged.routes])
      }
      if (dropReason !== null) {
        symbols.push(
          buildDroppedSymbol(
            candidate,
            dropReason,
            language.manifest.languageId,
            component,
            confidence,
            shape,
          ),
        )
        continue
      }

      const walkCtx: WalkContext<OpaqueAstNode> = { ...extractCtx, symbol: candidate }
      const body: BodyExtraction = language.walkBody(candidate, walkCtx)
      const ruleFault = writtenRulesFault(body.rules, language.manifest.name, candidate.id)
      if (ruleFault !== null) return faultedFile(ruleFault)
      let receiverClasses: ReceiverClasses = NO_RECEIVER_CLASSES
      let workspaceMembers: ReadonlySet<CallCandidate> = new Set()
      let receiverTypeValues: ReadonlyMap<CallCandidate, ImportedValue> = new Map()
      let receiverTypeDeclarations: ReadonlyMap<CallCandidate, ReceiverTypeDeclarations> = new Map()
      let classifyImports = importsSeenBy(effectImports ?? imports, candidate.name)
      const onChoices = new Map(
        body.calls
          .map((call) => [call, callsOnChoices(call)] as const)
          .filter(([, on]) => on.length > 0),
      )
      const read = [...body.calls, ...[...onChoices.values()].flat()]
      if (origins !== undefined && declarations !== null && body.calls.length > 0) {
        settledImports ??= await deadline.excluding(() =>
          origins.settleReadings(file.path, imports),
        )
        const settled = settledImports
        const seen = importsSeenBy(settled, candidate.name)
        // First, so a module a receiver's class is read from is parsed once for both.
        receiverClasses = await deadline.excluding(() =>
          origins.receiverClasses(
            file.path,
            seen,
            declarations.classes,
            read,
            enclosingClass(candidate),
          ),
        )
        const called = await deadline.excluding(() =>
          origins.workspaceMembers(file.path, seen, declarations, read),
        )
        workspaceMembers = new Set([...called, ...receiverClasses.statics])
        receiverTypeDeclarations = await deadline.excluding(() =>
          origins.receiverTypeDeclarations(file.path, seen, declarations.types, read),
        )
        effectImports ??= await deadline.excluding(() => origins.attachUpstream(file.path, settled))
        const upstream = importsSeenBy(effectImports, candidate.name)
        classifyImports = upstream
        if (readsValues) {
          classifyImports = await deadline.excluding(() =>
            origins.attachValues(file.path, upstream, read),
          )
          receiverTypeValues = await deadline.excluding(() =>
            origins.receiverTypeValues(file.path, seen, declarations.values, read),
          )
          classesByMethod ??= await deadline.excluding(() =>
            origins.classesByMethod(file.path, settled, declarations.classes),
          )
        }
      }

      const classifyCallsInput: ClassifyCallsInput = {
        calls: body.calls,
        onChoices,
        passed: body.passed ?? [],
        ...(body.accesses === undefined ? {} : { accesses: body.accesses }),
        effects,
        registry,
        config,
        component,
        candidate,
        file,
        language: language.manifest.languageId,
        frameworks: recorded,
        imports: classifyImports,
        ...(declarations === null ? {} : { declared: declarations.declared }),
        memberCalls: receiverClasses.members,
        workspaceMembers,
        inherited: receiverClasses.inherited,
        receiverTypeValues,
        receiverTypeDeclarations,
        ...(classesByMethod === null ? {} : { classesByMethod }),
        dropCFilter,
        timeoutEvents,
        classifyFailures,
        refusedDeclarations: input.refusedDeclarations,
        vocab,
      }
      if (config.classifyTimeoutMs !== undefined)
        classifyCallsInput.classifyTimeoutMs = config.classifyTimeoutMs
      const {
        effects: classifiedEffects,
        calls: keptCalls,
        dynamicCallSites: fileDynamicCallSites,
        declinedCalls: fileDeclinedCalls,
        thisBindings: fileThisBindings,
        declaredReceiverTypes: fileDeclaredReceiverTypes,
        importedReceivers: fileImportedReceivers,
        receiverCalls: fileReceiverCalls,
        unboundHeads: fileUnboundHeads,
        localHeads: fileLocalHeads,
        wrappedReferences: fileWrappedReferences,
      } = classifyCalls(classifyCallsInput)
      dynamicCallSites.push(...fileDynamicCallSites)
      declinedCalls.push(...fileDeclinedCalls)
      thisBindings.push(...fileThisBindings)
      declaredReceiverTypes.push(...fileDeclaredReceiverTypes)
      importedReceivers.push(...fileImportedReceivers)
      receiverCalls.push(...fileReceiverCalls)
      unboundHeads.push(...fileUnboundHeads)
      localHeads.push(...fileLocalHeads)
      wrappedReferences.push(...fileWrappedReferences)

      const runByFramework = new Set(merged.calls.map(spelledOnLine))
      const ownCalls = keptCalls.filter(
        (call) => call.passed !== true || !runByFramework.has(spelledOnLine(call)),
      )
      const runByReference = merged.calls.filter((call) => !holdsCall(ownCalls, call))
      for (const call of runByReference) {
        const { target, line, receiverType, receiverCall } = call
        const key = makeSymbolCallKey(candidate.id, line, target)
        if (receiverType !== undefined) declaredReceiverTypes.push([key, receiverType])
        if (receiverCall !== undefined) {
          const site = makeCallSiteKey(file.path, receiverCall.line, receiverCall.target)
          receiverCalls.push([key, site])
        }
        // A name is one the file binds, so what it is a member of may be another module's value.
        if (readsReceiver(call)) localHeads.push(key)
        else importedReceivers.push(key)
      }

      const normalized = language.normalizeAst(candidate)
      symbols.push(
        buildKeptSymbol({
          candidate,
          language: language.manifest.languageId,
          component,
          rules: body.rules,
          effects: classifiedEffects,
          // Last among a shared line's calls, as the stable sort by line keeps them: a Call has no
          // column to place them by.
          calls: [
            ...ownCalls,
            ...runByReference.map(({ target, line }) => ({ target, line, resolved: null })),
          ],
          middleware,
          normalizedAstString: normalized,
          confidence,
          shape,
        }),
      )
    }

    log.debug(`scan/pipeline: ${file.path} produced ${symbols.length} symbols`)
    // Each lookup asks the language's resolver, so only a file something reads the answer for is
    // mapped. Call resolution binds names through the file's imports for each call it makes, for
    // what it re-exports as a barrel, and for each type or name a declaration of it says a value
    // is: an `extends`, an `implements`, a variable's type, what a function gives back, a token or
    // a class a container is handed. The Component graph draws an edge for each import of a file in
    // a Component.
    const namesTypes =
      classHeritages.length +
      declaredInterfaces.length +
      injections.length +
      providers.length +
      valueTypes.length +
      returnSources.length
    const loadedInPlace = routeDeclarations.flatMap(([, declared]) =>
      declared.flatMap(moduleLoadedBy),
    )
    const readsMapping =
      component !== null ||
      loadedInPlace.length > 0 ||
      symbols.some((symbol) => symbol.calls.length > 0) ||
      writtenImports.some((edge) => reexportsAny(edge) || reexportsAnyType(edge)) ||
      namesTypes > 0
    const specifierPaths =
      origins === undefined || !readsMapping
        ? []
        : await deadline.excluding(() =>
            origins.mapSpecifiers(file.path, [
              ...writtenImports.map(({ source }) => source),
              ...loadedInPlace,
            ]),
          )

    return {
      kind: "extracted",
      path: file.path,
      parseErrors,
      symbols,
      imports,
      separatePackage,
      exportedNames,
      directives,
      timeoutEvents,
      classifyFailures,
      dynamicCallSites,
      declinedCalls,
      thisBindings,
      declaredReceiverTypes,
      importedReceivers,
      classHeritages,
      declaredInterfaces,
      injections,
      providers,
      routeDeclarations,
      valueTypes,
      returnSources,
      receiverCalls,
      unboundHeads,
      localHeads,
      wrappedReferences,
      specifierPaths,
      fault: null,
    }
  } finally {
    if (parseResult.tree !== null) {
      releaseParsedTree(language, parseResult.tree, file, input.treeReleaseFailures)
    }
    for (const companion of companions.opened) {
      if (companion.tree === null) continue
      releaseParsedTree(
        companion.language,
        companion.tree,
        companion.file,
        input.treeReleaseFailures,
      )
    }
  }
}

// A plugin outside the tree may write anything, and a heritage is only a hint.
function classHeritageOf(candidate: SymbolCandidate<OpaqueAstNode>): ClassHeritageEntry[] {
  const { id, kind, superclass, instanceMembers } = candidate
  if (kind !== "class" || typeof superclass !== "string") return []
  const members = Array.isArray(instanceMembers) ? instanceMembers : []
  return [[id, { superclass, instanceMembers: members.filter((name) => typeof name === "string") }]]
}

const DECLARES_INTERFACES: ReadonlySet<SymbolKind> = new Set(["class", "enum", "interface"])

function declaredInterfacesOf(
  candidate: SymbolCandidate<OpaqueAstNode>,
): DeclaredInterfacesEntry[] {
  const { id, interfaces } = candidate
  if (!declaresKind(candidate, DECLARES_INTERFACES) || !Array.isArray(interfaces)) return []
  const names = interfaces.filter((name) => typeof name === "string")
  return names.length === 0 ? [] : [[id, names]]
}

function valueTypeOf(candidate: SymbolCandidate<OpaqueAstNode>): ValueTypeEntry[] {
  const { id, kind, valueType } = candidate
  const variable = kind === "const" || kind === "variable"
  return variable && typeof valueType === "string" ? [[id, valueType]] : []
}

// A plugin outside the tree may write anything, and a value with two sources names neither.
function returnSourceOf(
  candidate: SymbolCandidate<OpaqueAstNode>,
  file: string,
): ReturnSourceEntry[] {
  const { id, kind, returns } = candidate
  if (typeof returns !== "object" || returns === null) return []
  const source = returnSourceFrom(returns, kind, file)
  return source === null ? [] : [[id, source]]
}

const RETURN_SOURCE_KEYS = ["type", "call", "reference", "self"] as const

function returnSourceFrom(returns: object, kind: string, file: string): ReturnSource | null {
  const written = RETURN_SOURCE_KEYS.filter(
    (key) => key in returns && Reflect.get(returns, key) !== undefined,
  )
  const [key, ...others] = written
  if (key === undefined || others.length > 0) return null
  const value: unknown = Reflect.get(returns, key)
  if (kind === "const" || kind === "variable") {
    return key === "reference" && isName(value) ? { reference: value } : null
  }
  if (kind !== "function" && kind !== "method") return null
  switch (key) {
    case "type":
      return isName(value) ? { type: value } : null
    case "self":
      return value === true ? { self: true } : null
    case "call":
      return isCallSiteRef(value)
        ? { callSite: makeCallSiteKey(file, value.line, value.target) }
        : null
    default:
      return null
  }
}

function isName(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
}

const NO_RECEIVER_CLASSES: ReceiverClasses = {
  members: new Set(),
  statics: new Set(),
  inherited: new Map(),
}

export function releaseParsedTree(
  language: LanguagePlugin,
  tree: ParsedTree,
  file: SourceFile,
  failures: TreeReleaseFailure[],
): void {
  const release: unknown = language.releaseTree
  if (release === undefined || release === null) return

  const record = (detail: string): void => {
    failures.push({ plugin: language.manifest.name, file: file.path, detail })
  }

  if (typeof release !== "function") {
    record(`releaseTree is ${describeJsonType(release)}, not a function`)
    return
  }
  try {
    ;(release as (this: LanguagePlugin, tree: ParsedTree) => void).call(language, tree)
  } catch (error) {
    record(describeThrown(error))
  }
}

/** The module a route is mounted from where the file imports none: `include("shop.urls")`. */
function moduleLoadedBy(declaration: RouteDeclaration): string[] {
  return declaration.kind === "mount" && declaration.module !== undefined
    ? [declaration.module]
    : []
}

/** Whether the code calls on the same line what a framework plugin says is run there by reference. */
function holdsCall(own: readonly Call[], { target, line }: CallSiteRef): boolean {
  return own.some((call) => call.line === line && call.target === target)
}

/** The class whose static members a candidate's `this` can be: its own, or the one it is a member of. */
function enclosingClass({ kind, name }: SymbolCandidate<OpaqueAstNode>): string | null {
  if (kind === "class") return name
  const owner = name.slice(0, name.length - lastSegment(name).length).replace(/(?:\.|::)$/, "")
  return owner === "" ? null : owner
}
