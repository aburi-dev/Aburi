import {
  type Call,
  type CallResolutionStats,
  type ComponentId,
  type Confidence,
  type ImportEdge,
  type IR,
  type Symbol as IRSymbol,
  isTestCode,
  type PublicModule,
  type SymbolId,
  type UnresolvedCallDiagnostic,
} from "@aburi/types"
import {
  CALL_SITE_KEY_SEPARATOR,
  type ClassHeritages,
  type DeclaredInterfaces,
  type DeclaredReceiverTypes,
  type Injections,
  makeCallSiteKey,
  makeSymbolCallKey,
  NO_THIS_BINDINGS,
  type Providers,
  type ReceiverCalls,
  type ReturnSources,
  type ThisBindingSites,
  type ValueTypes,
} from "./call-site"
import {
  buildCallResolutionStats,
  classifyUnresolved,
  compareDiagnostic,
  type WorkspaceNames,
  workspaceNamesOf,
} from "./callgraph-diagnostics"
import { FunctionNames } from "./callgraph-functions"
import { buildSymbolTable } from "./callgraph-index"
import { CallResolver, type HeldMemberReference } from "./callgraph-outcomes"
import {
  classesHolding,
  collectParameterNames,
  importReachOf,
  importsReadBy,
  isWorkspaceSpecifier,
  mappedTargetOf,
  newTrace,
  type ResolutionHit,
  type ResolutionRun,
  type ResolveTargetContext,
  resolveTarget,
  resolveThroughImportedValue,
  splitTargetSegments,
} from "./callgraph-scopes"
import {
  layoutOf,
  type MappedSpecifier,
  type ModuleLayouts,
  namesWorkspacePackages,
} from "./callgraph-specifier"
import { CoreError } from "./errors"
import type { ReceiverHint } from "./lsp/enrich"
import { emptyHintUsage, type LspHintUsage } from "./lsp/stats"
import { compareCodeUnit } from "./order"
import { type PublicSurface, publicModulesOf } from "./public-modules"

export interface CallEdge {
  from: SymbolId
  to: SymbolId
  via: "call"
  confidence: Confidence
  line: number
}

export interface ResolveCallGraphInput {
  symbols: readonly IRSymbol[]
  importsByFile: ReadonlyMap<string, readonly ImportEdge[]>
  /** By language: how its modules are laid out. A language left out has the ECMAScript layout. */
  moduleLayouts?: ModuleLayouts
  receiverHints?: ReadonlyMap<string, ReceiverHint>
  implementerHints?: ReadonlyMap<SymbolId, readonly SymbolId[]>
  dynamicCallSites?: ReadonlySet<string>
  /** By `makeSymbolCallKey`: the named type each call's receiver is declared with. */
  declaredReceiverTypes?: DeclaredReceiverTypes
  /** By `makeSymbolCallKey`: each call whose receiver's leading name an import of its file binds. */
  importedReceivers?: ReadonlySet<string>
  /** By `makeSymbolCallKey`: each call whose leading name no scope around it declares. */
  unboundHeads?: ReadonlySet<string>
  /** By `makeSymbolCallKey`: each call whose leading name a scope nearer it than the module declares. */
  localHeads?: ReadonlySet<string>
  /** By `makeSymbolCallKey`: each reference passed to a call whose result, a function, runs it. */
  wrappedReferences?: ReadonlySet<string>
  classHeritages?: ClassHeritages
  declaredInterfaces?: DeclaredInterfaces
  /**
   * Whether a workspace path is a test file's. A class that is test code, for its file or by its
   * own mark, implements nothing a call outside test code reaches. Left out, no file is.
   */
  isTestFile?: (file: string) => boolean
  /** By constructor Symbol id: each parameter property a framework's container fills, by token. */
  injections?: Injections
  /** By module Symbol id: each token it registers with a framework's container. */
  providers?: Providers
  /** By `makeCallSiteKey`: what `this` is where each call through it is written. */
  thisBindings?: ThisBindingSites
  /** By variable Symbol id: the named type its module declares its value with. */
  valueTypes?: ValueTypes
  /** By function or variable Symbol id: what a call of it gives back, as its declaration says. */
  returnSources?: ReturnSources
  /** By `makeSymbolCallKey`: the call whose result each call's receiver is. */
  receiverCalls?: ReceiverCalls
  /**
   * By importing file, then by bare specifier: the workspace-relative paths the language's import
   * resolver and the workspace's package manifests map the specifier to.
   */
  specifierPaths?: ReadonlyMap<string, ReadonlyMap<string, MappedSpecifier>>
  /**
   * The `package.json` names of the workspace's packages, private ones included. A named import of
   * a bare specifier that reaches no file the scan read ends the search when the specifier's
   * package name is none of these, and goes on to component scope otherwise, as an alias with no
   * package name (`@/lib`, `#lib`) does. Left out, no package is the workspace's, so a call into one
   * whose manifest names only built output finds nothing by name.
   */
  workspacePackageNames?: ReadonlySet<string>
  /**
   * Whether a bare specifier of an ECMAScript file names a package the file is known to import:
   * one a manifest declares, or a builtin. `foreignNamesakes` leaves it out, since it is no path
   * alias. Left out, no specifier is.
   */
  isKnownPackage?: (file: string, specifier: string) => boolean
  /**
   * By language: every file the scan read, Symbols or not, so that a specifier naming a barrel
   * that only re-exports still reaches it.
   */
  moduleFiles?: ReadonlyMap<string, ReadonlySet<string>>
  /**
   * By file: the package it declares apart from its directory's, for a language whose packages
   * are directories (`ParseResult.separatePackage`).
   */
  separatePackages?: ReadonlyMap<string, string>
  /** By file: the names its own statements export (`ParseResult.exportedNames`). */
  exportedNames?: ReadonlyMap<string, readonly string[]>
  /** By Symbol id: names it refers to without calling them, as a route names its router. */
  references?: ReadonlyMap<SymbolId, readonly Reference[]>
  /** Whose public modules to read, the `publicApi` each Component declares. */
  publicSurfaces?: readonly PublicSurface[]
  /** The workspace files the scan found and did not read: where a re-export may lead unseen. */
  unreadFiles?: ReadonlySet<string>
  /** The classes to find each of `methods` in, as an instance has it, declared or inherited. */
  classMembers?: { readonly classes: readonly SymbolId[]; readonly methods: readonly SymbolId[] }
}

/**
 * A name the file binds, what `name` reads off a module loaded in place, empty for the whole, or a
 * member of a value the Symbol holds.
 */
export type Reference =
  string | { readonly module: string; readonly name: string } | HeldMemberReference

/** By Symbol id, then by `referenceKey`: the kept Symbol each of its references binds. */
export type ResolvedReferences = ReadonlyMap<SymbolId, ReadonlyMap<string, SymbolId>>

/** By method Symbol id: the classes asked for whose instances have it. */
export type ClassesHolding = ReadonlyMap<SymbolId, readonly SymbolId[]>

export function referenceKey(reference: Reference): string {
  if (typeof reference === "string") return reference
  if ("module" in reference) return `${reference.name}\0${reference.module}`
  const { name, receiverType = "", receiverCall } = reference
  const call = receiverCall === undefined ? "" : `${receiverCall.line}\0${receiverCall.target}`
  return `${name}\0${receiverType}\0${call}`
}

export interface ResolveCallGraphResult {
  symbols: IRSymbol[]
  edges: CallEdge[]
  stats: CallResolutionStats
  diagnostics: UnresolvedCallDiagnostic[]
  lspHintUsage: Readonly<LspHintUsage>
  /**
   * By bare specifier, in code-unit order: how many calls ended unresolved at a package's export
   * that a Symbol of the workspace shares the spelling of, but for the packages `isKnownPackage`
   * names.
   */
  foreignNamesakes: ReadonlyMap<string, number>
  references: ResolvedReferences
  classesHolding: ClassesHolding
  /** By Component: what `Component.publicModules` records, for each that has a module to read. */
  publicModules: ReadonlyMap<ComponentId, readonly PublicModule[]>
}

export function resolveCallGraph(input: ResolveCallGraphInput): ResolveCallGraphResult {
  const receiverHints = input.receiverHints ?? EMPTY_RECEIVER_HINTS
  assertReceiverHintKeys(receiverHints)
  const dynamicCallSites = input.dynamicCallSites ?? EMPTY_CALL_SITE_KEYS
  const declaredReceiverTypes = input.declaredReceiverTypes ?? EMPTY_DECLARED_RECEIVER_TYPES
  const importedReceivers = input.importedReceivers ?? EMPTY_CALL_SITE_KEYS
  const unboundHeads = input.unboundHeads ?? EMPTY_CALL_SITE_KEYS
  const isTestFile = input.isTestFile ?? NO_TEST_FILE
  const run: ResolutionRun = {
    table: buildSymbolTable({
      symbols: input.symbols,
      ...(input.moduleFiles === undefined ? {} : { moduleFiles: input.moduleFiles }),
      ...(input.moduleLayouts === undefined ? {} : { layouts: input.moduleLayouts }),
      ...(input.separatePackages === undefined ? {} : { separatePackages: input.separatePackages }),
    }),
    classHeritages: input.classHeritages ?? new Map(),
    declaredInterfaces: input.declaredInterfaces ?? new Map(),
    valueTypes: input.valueTypes ?? new Map(),
    isTestCode: (symbol) => isTestCode(symbol) || isTestFile(symbol.source.file),
    implementers: null,
    injections: input.injections ?? new Map(),
    providers: input.providers ?? new Map(),
    registrations: null,
    layouts: input.moduleLayouts ?? NO_LAYOUTS,
    relativeTargets: new Map(),
    specifierPaths: input.specifierPaths ?? new Map(),
    workspacePackageNames: input.workspacePackageNames ?? EMPTY_NAMES,
    mappedTargets: new Map(),
    importsByFile: input.importsByFile,
    exportedNames: input.exportedNames ?? new Map(),
    moduleExports: null,
  }

  const namesByLanguage = new Map<string, WorkspaceNames>()
  const namesOf = (language: string): WorkspaceNames => {
    let names = namesByLanguage.get(language)
    if (names === undefined) {
      const files = run.table.filesByLanguage.get(language)
      names = workspaceNamesOf(
        input.symbols.filter((symbol) => symbol.language === language),
        new Map([...input.importsByFile].filter(([file]) => files?.has(file) === true)),
      )
      namesByLanguage.set(language, names)
    }
    return names
  }
  const reach = importReachOf(run)
  const isKnownPackage = (caller: IRSymbol, specifier: string): boolean =>
    namesWorkspacePackages(layoutOf(run.layouts, caller.language)) &&
    input.isKnownPackage?.(caller.source.file, specifier) === true

  const returnSources = input.returnSources ?? EMPTY_RETURN_SOURCES
  const resolver = new CallResolver({
    run,
    symbols: input.symbols,
    receiverHints,
    declaredReceiverTypes,
    importedReceivers,
    localHeads: input.localHeads ?? EMPTY_CALL_SITE_KEYS,
    receiverCalls: input.receiverCalls ?? EMPTY_RECEIVER_CALLS,
    returnSources,
    thisBindings: input.thisBindings ?? NO_THIS_BINDINGS,
  })
  const functions = new FunctionNames({
    run,
    resolver,
    returnSources,
    wrappedReferences: input.wrappedReferences ?? EMPTY_CALL_SITE_KEYS,
  })

  const nextSymbols: IRSymbol[] = []
  const edges: CallEdge[] = []
  const diagnostics: UnresolvedCallDiagnostic[] = []
  const lspHintUsage = emptyHintUsage()
  const foreignNamesakes = new Map<string, number>()
  let totalCalls = 0
  let resolvedCalls = 0

  for (const symbol of input.symbols) {
    if (symbol.calls.length === 0) {
      nextSymbols.push(symbol)
      continue
    }
    const imports = importsReadBy(run, symbol)
    const updatedCalls = symbol.calls.flatMap((call): Call | [] => {
      if (call.resolved !== null) {
        resolvedCalls++
        if (run.table.allById.has(call.resolved)) {
          edges.push(recordedCallEdge(symbol, call.line, call.resolved))
        }
        return call
      }
      const { hit, trace, hinted } = resolver.outcomeOf(symbol, call)
      if (call.passed === true && !functions.isNamedBy(hit)) return []
      if (hinted?.outcome === "rejected") lspHintUsage[hinted.reason] += 1
      if (hinted?.outcome === "hit") lspHintUsage.consumed += 1
      if (hit === null) {
        const specifier = trace.foreignNamesake
        if (specifier !== null && !isKnownPackage(symbol, specifier)) {
          foreignNamesakes.set(specifier, (foreignNamesakes.get(specifier) ?? 0) + 1)
        }
        const callSiteKey = makeCallSiteKey(symbol.source.file, call.line, call.target)
        diagnostics.push(
          classifyUnresolved({
            caller: symbol,
            target: call.target,
            line: call.line,
            imports,
            trace,
            dynamicReceiver: dynamicCallSites.has(callSiteKey),
            reachesWorkspace: (specifier) =>
              isWorkspaceSpecifier(run, symbol.language, specifier) ||
              mappedTargetOf(run, symbol.language, symbol.source.file, specifier) !== null,
            unboundHead: unboundHeads.has(makeSymbolCallKey(symbol.id, call.line, call.target)),
            names: namesOf(symbol.language),
            reachesAny: (files) => reach.reachesAny(symbol.language, symbol.source.file, files),
          }),
        )
        const runsLocal = trace.localShadow && splitTargetSegments(call.target).length === 1
        return runsLocal ? { ...call, local: true } : call
      }
      resolvedCalls++
      edges.push({
        from: symbol.id,
        to: hit.id,
        via: "call",
        confidence: hit.confidence,
        line: call.line,
      })
      return { ...call, resolved: hit.id }
    })
    totalCalls += updatedCalls.length
    nextSymbols.push({ ...symbol, calls: updatedCalls })
  }

  edges.sort(compareCallEdge)
  diagnostics.sort(compareDiagnostic)
  return {
    symbols: nextSymbols,
    edges,
    stats: buildCallResolutionStats(totalCalls, resolvedCalls, diagnostics),
    diagnostics,
    lspHintUsage,
    foreignNamesakes: new Map([...foreignNamesakes].sort(([a], [b]) => compareCodeUnit(a, b))),
    references: resolveReferences(run, resolver, input.references),
    classesHolding: classesHolding(run, input.classMembers),
    publicModules: publicModulesOf(run, input.publicSurfaces ?? [], {
      unread: input.unreadFiles ?? NO_FILES,
      isTest: isTestFile,
    }),
  }
}

// A reference is bound as a call's head is, but nothing runs: no hint stands in, and a type only
// where the reference says one.
function resolveReferences(
  run: ResolutionRun,
  resolver: CallResolver,
  references: ReadonlyMap<SymbolId, readonly Reference[]> | undefined,
): ResolvedReferences {
  const resolved = new Map<SymbolId, Map<string, SymbolId>>()
  for (const [id, referred] of references ?? []) {
    const caller = run.table.allById.get(id)
    if (caller === undefined) continue
    const imports = importsReadBy(run, caller)
    const parameterNames = collectParameterNames(caller)
    const bound = new Map<string, SymbolId>()
    for (const reference of referred) {
      const hit =
        typeof reference !== "string" && !("module" in reference)
          ? resolver.heldMember(caller, reference)
          : resolveNamed({
              run,
              caller,
              parameterNames,
              ...(typeof reference === "string"
                ? { target: reference, imports }
                : loadedInPlace(reference)),
            })
      if (hit !== null) bound.set(referenceKey(reference), hit.id)
    }
    if (bound.size > 0) resolved.set(id, bound)
  }
  return resolved
}

/** What a name reaches, read off the value another module declares where it is a member of one. */
function resolveNamed(ctx: ResolveTargetContext): ResolutionHit | null {
  const trace = newTrace()
  return resolveTarget(ctx, trace) ?? resolveThroughImportedValue(ctx, trace)
}

// Spelled as no name a file binds is.
const LOADED = "<loaded>"

/** A module loaded in place, read as the file's one import of it under a name of its own. */
function loadedInPlace({ module, name }: { module: string; name: string }): {
  target: string
  imports: readonly ImportEdge[]
} {
  const edge: ImportEdge = {
    source: module,
    symbols: "*",
    line: 0,
    dynamic: false,
    namespaceBinding: LOADED,
  }
  return { target: name === "" ? LOADED : `${LOADED}.${name}`, imports: [edge] }
}

const EMPTY_CALL_SITE_KEYS: ReadonlySet<string> = new Set()
const NO_LAYOUTS: ModuleLayouts = new Map()
const EMPTY_NAMES: ReadonlySet<string> = new Set()
const NO_FILES: ReadonlySet<string> = new Set()
const EMPTY_RECEIVER_HINTS: ReadonlyMap<string, ReceiverHint> = new Map()
const EMPTY_DECLARED_RECEIVER_TYPES: DeclaredReceiverTypes = new Map()
const EMPTY_RECEIVER_CALLS: ReceiverCalls = new Map()
const EMPTY_RETURN_SOURCES: ReturnSources = new Map()
const NO_TEST_FILE = (_file: string): boolean => false

function assertReceiverHintKeys(hints: ReadonlyMap<string, ReceiverHint>): void {
  for (const key of hints.keys()) {
    if (key.includes(CALL_SITE_KEY_SEPARATOR)) continue
    throw new CoreError(
      `resolveCallGraph: receiverHints key ${JSON.stringify(key)} was not built by makeCallSiteKey(file, line, target)`,
      { code: "receiver-hint-key-malformed", value: key },
    )
  }
}

export function reconstructCallEdgesFromIR(ir: IR): CallEdge[] {
  const edges: CallEdge[] = []
  for (const symbol of ir.symbols) {
    for (const call of symbol.calls) {
      if (call.resolved !== null) edges.push(recordedCallEdge(symbol, call.line, call.resolved))
    }
  }
  return edges.sort(compareCallEdge)
}

// A call records what it resolved to and not how surely, so its edge is as sure as its caller.
function recordedCallEdge(caller: IRSymbol, line: number, to: SymbolId): CallEdge {
  return { from: caller.id, to, via: "call", confidence: caller.confidence, line }
}

function compareCallEdge(a: CallEdge, b: CallEdge): number {
  return compareCodeUnit(a.from, b.from) || compareCodeUnit(a.to, b.to) || a.line - b.line
}
