import {
  ABSTRACT_DECLARATION_DERIVED_BY,
  CALL_ARGUMENT_FUNCTION_DERIVED_BY,
  type Confidence,
  FIELD_ASSIGNED_FUNCTION_DERIVED_BY,
  type ImportEdge,
  type Symbol as IRSymbol,
  isSubmoduleReading,
  type SymbolId,
  type SymbolKind,
} from "@aburi/types"
import type {
  ClassHeritages,
  DeclaredInterfaces,
  Injections,
  Providers,
  ValueTypes,
} from "./call-site"
import {
  IMPLEMENTED_KINDS,
  Implementers,
  soleImplementation,
  VALUE_KINDS,
} from "./callgraph-dispatch"
import { type ExportReading, type ModuleExportSources, ModuleExports } from "./callgraph-exports"
import { componentKeyOf, isAssignedMember, type SymbolTable } from "./callgraph-index"
import { ContainerRegistrations } from "./callgraph-injection"
import { ImportReach } from "./callgraph-reach"
import {
  dirname,
  isRelativeSpecifier,
  layoutOf,
  type MappedSpecifier,
  type ModuleLayouts,
  namesWorkspacePackages,
  resolveRelativeSpecifier,
  type SpecifierTarget,
} from "./callgraph-specifier"
import { packageName } from "./component-manifest"
import { declaresKind } from "./declared-kinds"
import { pathWithinExports } from "./export-names"
import {
  DEFAULT_EXPORT_NAME,
  EXPORT_ASSIGNMENT_NAME,
  importBindsLocal,
  importsSeenBy,
  pastNamespaceBinding,
  splitAliasedImportName,
} from "./import-edge"

export interface ResolutionTrace {
  ambiguousCandidates: Set<SymbolId>
  /** A parameter, or a name the language marks a scope inside the module as binding, is the head. */
  localShadow: boolean
  unnamedReceiver: boolean
  /** A re-export the head's import leads through names a bare specifier outside the workspace. */
  reexportedFromOutside: boolean
  /** The head's import reaches a name its module's star exports disagree on. */
  conflictingExport: boolean
  /**
   * The bare specifier of the package whose export ended the search, where component or
   * workspace scope holds a Symbol the target spells.
   */
  foreignNamesake: string | null
}

export function newTrace(): ResolutionTrace {
  return {
    ambiguousCandidates: new Set(),
    localShadow: false,
    unnamedReceiver: false,
    reexportedFromOutside: false,
    conflictingExport: false,
    foreignNamesake: null,
  }
}

export function collectParameterNames(symbol: IRSymbol): ReadonlySet<string> {
  const inputs = symbol.signature?.inputs
  if (inputs === undefined) return EMPTY_NAME_SET
  const out = new Set<string>()
  for (const input of inputs) {
    out.add(input.name)
    if (input.bindings === undefined) continue
    for (const binding of input.bindings) out.add(binding)
  }
  return out
}

const EMPTY_NAME_SET: ReadonlySet<string> = new Set()

export interface ResolutionHit {
  id: SymbolId
  confidence: Confidence
  /** Found because its name is spelled as the target is, not through what binds the target. */
  bySpelling?: true
}

export interface ResolutionRun {
  table: SymbolTable
  layouts: ModuleLayouts
  relativeTargets: Map<string, string | null>
  /** By importing file, then by bare specifier: the paths its language maps the specifier to. */
  specifierPaths: ReadonlyMap<string, ReadonlyMap<string, MappedSpecifier>>
  /** The `package.json` names of the workspace's packages, private ones included. */
  workspacePackageNames: ReadonlySet<string>
  mappedTargets: Map<string, SpecifierTarget | null>
  /** Every file's import edges, which say what a module re-exports. */
  importsByFile: ReadonlyMap<string, readonly ImportEdge[]>
  /** By file: the names its own statements export, whether or not a Symbol stands for them. */
  exportedNames: ReadonlyMap<string, readonly string[]>
  /** Built the first time an import is followed into a module the scan read. */
  moduleExports: ModuleExports | null
  classHeritages: ClassHeritages
  declaredInterfaces: DeclaredInterfaces
  valueTypes: ValueTypes
  isTestFile: (file: string) => boolean
  /**
   * Built the first time a receiver's type is an interface or a type alias, or a call goes through
   * a member a container fills.
   */
  implementers: Implementers | null
  /** By constructor Symbol id: each parameter property a framework's container fills. */
  injections: Injections
  /** By module Symbol id: each token it registers with a framework's container. */
  providers: Providers
  /** Built the first time a call goes through a member a container fills. */
  registrations: ContainerRegistrations | null
}

export interface ResolveTargetContext {
  run: ResolutionRun
  caller: IRSymbol
  target: string
  imports: readonly ImportEdge[]
  parameterNames: ReadonlySet<string>
  /** The language marks a scope nearer the call than the module as binding the target's head. */
  localHead?: boolean
  /** The Symbols a binding may reach: the kept ones unless a caller says otherwise. */
  reachable?: { has(id: SymbolId): boolean }
  /** The target names a type, which a type-only import binds as well as a value import does. */
  readsType?: true
}

export function resolveTarget(
  ctx: ResolveTargetContext,
  trace: ResolutionTrace,
): ResolutionHit | null {
  const [head, ...tail] = splitTargetSegments(ctx.target)
  if (head === undefined) {
    trace.unnamedReceiver = true
    return null
  }

  if (ctx.localHead === true || ctx.parameterNames.has(head)) {
    trace.localShadow = true
    return null
  }

  // A receiver's keyword names no binding, unless an import binds it: Rust's `super::f()` names
  // the module above.
  if (
    (head === "this" || head === "super") &&
    !ctx.imports.some((edge) => importBindsLocal(edge, head))
  ) {
    trace.unnamedReceiver = true
    return null
  }

  // Component and workspace scope match the whole target by spelling, so past the declaration a
  // head is bound to they could only find a namesake.
  const bound = resolveBoundHead(ctx, head, tail, trace)
  if (bound?.foreign !== undefined && tail.length > 0 && hasNamesake(ctx)) {
    trace.foreignNamesake = bound.foreign
  }
  if (bound !== null) return bound.hit
  if (tail.length === 0) return null
  return resolveInComponentScope(ctx, trace) ?? resolveInWorkspaceScope(ctx, trace)
}

export function resolveThroughDeclaredType(
  ctx: ResolveTargetContext,
  type: string,
  trace: ResolutionTrace,
): ResolutionHit | null {
  const segments = splitTargetSegments(ctx.target)
  if (segments[0] === "super") return resolveThroughSuper(ctx, type, segments, trace)
  const bound = boundType(ctx, type)
  if (segments.length > 1) return resolveThroughValueOf(ctx, bound, trace)
  // The callee is itself the class: `cls(…)`, which may be a subclass the method was called on.
  return isValueType(bound) && ctx.run.table.keptSymbolIds.has(bound.id)
    ? { id: bound.id, confidence: "medium" }
    : null
}

export function resolveThroughImportedValue(
  ctx: ResolveTargetContext,
  trace: ResolutionTrace,
): ResolutionHit | null {
  return resolveThroughValueOf(ctx, importedValueTypeOf(ctx), trace)
}

// A language plugin reads one file at a time, so it types no call through a variable another module
// declares: that module's declaration gives the type, its name bound there.
export function importedValueTypeOf(ctx: ResolveTargetContext): IRSymbol | null {
  if (ctx.run.valueTypes.size === 0) return null
  const segments = splitTargetSegments(ctx.target)
  const [head, ...rest] = segments.slice(0, -1)
  if (head === undefined || ctx.parameterNames.has(head)) return null
  const reach = { ...ctx, reachable: ctx.run.table.allById }
  const id = resolveInImportScope(reach, head, rest, newTrace())?.hit?.id
  const variable = id === undefined ? undefined : ctx.run.table.allById.get(id)
  const type = id === undefined ? undefined : ctx.run.valueTypes.get(id)
  if (variable === undefined || type === undefined) return null
  return boundTypeWhere(ctx.run, variable, type)
}

// `this.<member>.<name>()` in an instance member of a class whose own constructor has the container
// fill `<member>` reaches what every class the container constructs for the token reaches. The
// container constructs that class and no subclass, and no class whose member is abstract.
export function resolveThroughInjection(ctx: ResolveTargetContext): ResolutionHit | null {
  const { run, caller } = ctx
  if (run.injections.size === 0) return null
  const segments = splitTargetSegments(ctx.target)
  const [head, member, name] = segments
  if (segments.length !== 3 || head !== "this" || member === undefined || name === undefined) {
    return null
  }
  const dot = caller.name.lastIndexOf(".")
  const classId =
    dot <= 0 ? null : declarationId(run, caller.source.file, caller.name.slice(0, dot))
  const owner = classId === null ? undefined : run.table.allById.get(classId)
  const constructorId =
    owner === undefined ? null : declarationId(run, owner.source.file, `${owner.name}.constructor`)
  const injected = constructorId === null ? undefined : run.injections.get(constructorId)
  const token = injected?.find((injection) => injection.member === member)?.token
  if (owner === undefined || token === undefined) return null
  const inTests = run.isTestFile(caller.source.file)
  if (subclassConstructsItself(run, owner, inTests)) return null
  run.registrations ??= new ContainerRegistrations({
    allById: run.table.allById,
    providers: run.providers,
    bindName: (declaration, written) => boundDeclarationWhere(run, declaration, written),
    isTestFile: run.isTestFile,
  })
  const classes = run.registrations.classesFor(caller, token, inTests)
  let reached: SymbolId | null = null
  for (const constructed of classes ?? []) {
    const hit = instanceMemberOf(run, constructed, name)
    if (hit === null || (reached !== null && hit.id !== reached)) return null
    const declared = run.table.allById.get(hit.id)
    if (declared?.derivedBy.includes(ABSTRACT_DECLARATION_DERIVED_BY) !== false) return null
    reached = hit.id
  }
  return reached === null ? null : { id: reached, confidence: "medium" }
}

// A subclass's own constructor asks the container for what it hands `super`, which may be another
// value than the class's constructor asks for. One a test file declares is constructed in tests alone.
function subclassConstructsItself(run: ResolutionRun, owner: IRSymbol, inTests: boolean): boolean {
  return implementers(run)
    .subclassesOf(owner)
    .some((subclass) => {
      if (!inTests && run.isTestFile(subclass.source.file)) return false
      return instanceMembersNamed(run, subclass, "constructor").length > 0
    })
}

// A value of the class, or of a subclass whose override may run instead, reaches the member the
// class declares or inherits; a value of an enum, the member the enum declares. A value of an
// interface or a type alias is one of its implementers'.
export function resolveThroughValueOf(
  ctx: ResolveTargetContext,
  type: IRSymbol | null,
  trace: ResolutionTrace,
): ResolutionHit | null {
  const segments = splitTargetSegments(ctx.target)
  const member = segments.at(-1)
  if (segments.length < 2 || member === undefined || type === null) return null
  if (isValueType(type)) return instanceMemberOf(ctx.run, type, member, trace)
  return implementedMemberOf(ctx.run, type, member, ctx.caller, trace)
}

function isValueType(type: IRSymbol | null): type is IRSymbol {
  return type !== null && declaresKind(type, VALUE_KINDS)
}

/** The edges a Symbol's code reads: its file's, as `importsSeenBy` narrows them to the Symbol. */
export function importsReadBy(run: ResolutionRun, symbol: IRSymbol): readonly ImportEdge[] {
  return importsSeenBy(run.importsByFile.get(symbol.source.file) ?? [], symbol.name)
}

// A variable naming a function is read where it is declared, whatever a drop rule removed.
export function resolveReference(
  run: ResolutionRun,
  variable: IRSymbol,
  reference: string,
): ResolutionHit | null {
  const ctx = {
    run,
    caller: variable,
    target: reference,
    imports: importsReadBy(run, variable),
    parameterNames: EMPTY_NAME_SET,
    reachable: run.table.allById,
  }
  return resolveTarget(ctx, newTrace())
}

function instanceMemberOf(
  run: ResolutionRun,
  type: IRSymbol | null,
  member: string,
  trace?: ResolutionTrace,
): ResolutionHit | null {
  for (const owner of classChain(run, type)) {
    const declared = instanceMembersNamed(run, owner, member)
    const [only, ...others] = declared
    if (only === undefined) {
      if (declaresMember(run, owner, member)) return null
      continue
    }
    if (others.length > 0) {
      for (const symbol of declared) trace?.ambiguousCandidates.add(symbol.id)
      return null
    }
    // The value may be a subclass's, whose override then runs.
    if (!run.table.keptSymbolIds.has(only.id)) return null
    return { id: only.id, confidence: "medium" }
  }
  return null
}

// Every implementer must reach the one member, since any of them may be the value. A test's fake
// is no value outside the test files.
function implementedMemberOf(
  run: ResolutionRun,
  type: IRSymbol,
  member: string,
  caller: IRSymbol,
  trace: ResolutionTrace,
): ResolutionHit | null {
  const outsideTests = !run.isTestFile(caller.source.file)
  const reached = new Map<SymbolId, IRSymbol>()
  for (const implementer of implementers(run).of(type)) {
    if (outsideTests && run.isTestFile(implementer.source.file)) continue
    const hit = instanceMemberOf(run, implementer, member, trace)
    const implemented = hit === null ? undefined : run.table.allById.get(hit.id)
    if (implemented === undefined) return null
    reached.set(implemented.id, implemented)
  }
  const sole = soleImplementation([...reached.values()])
  return sole === null ? null : { id: sole.id, confidence: "medium" }
}

function implementers(run: ResolutionRun): Implementers {
  run.implementers ??= new Implementers({
    allById: run.table.allById,
    declaredInterfaces: run.declaredInterfaces,
    classHeritages: run.classHeritages,
    bindType: (declaration, name) => boundTypeWhere(run, declaration, name),
    superclassOf: (owner) => superclassOf(run, owner),
  })
  return run.implementers
}

// `super` names the class the caller's class extends, which no subclass replaces: `super(…)`
// constructs it, and `super.<member>` reads its prototype, where a field is not.
function resolveThroughSuper(
  ctx: ResolveTargetContext,
  type: string,
  segments: readonly string[],
  trace: ResolutionTrace,
): ResolutionHit | null {
  const extended = boundClass(ctx, type)
  if (segments.length === 1) {
    return extended !== null && ctx.run.table.keptSymbolIds.has(extended.id)
      ? { id: extended.id, confidence: "high" }
      : null
  }
  const member = segments[1]
  if (segments.length !== 2 || member === undefined) return null
  for (const owner of classChain(ctx.run, extended)) {
    const named = instanceMembersNamed(ctx.run, owner, member)
    const [declared, ...others] = named
    if (declared === undefined) {
      if (declaresMember(ctx.run, owner, member)) return null
      continue
    }
    if (others.length > 0) {
      for (const symbol of named) trace.ambiguousCandidates.add(symbol.id)
      return null
    }
    if (isHeldByField(declared)) return null
    if (!ctx.run.table.keptSymbolIds.has(declared.id)) return null
    return { id: declared.id, confidence: "high" }
  }
  return null
}

// A cycle of classes extending one another ends the chain where it would come round again.
function* classChain(run: ResolutionRun, first: IRSymbol | null): Iterable<IRSymbol> {
  const seen = new Set<SymbolId>()
  for (let owner = first; owner !== null; owner = superclassOf(run, owner)) {
    if (seen.has(owner.id)) return
    seen.add(owner.id)
    yield owner
  }
}

/** By method, those of `classes` whose instances have it; a test's class holds only a test's. */
export function classesHolding(
  run: ResolutionRun,
  asked:
    | { readonly classes: readonly SymbolId[]; readonly methods: readonly SymbolId[] }
    | undefined,
): Map<SymbolId, SymbolId[]> {
  const holding = new Map<SymbolId, SymbolId[]>()
  if (asked === undefined) return holding
  const { allById, moduleOf } = run.table
  const declared = new Map<string, { id: SymbolId; member: string; inTest: boolean }[]>()
  for (const id of asked.methods) {
    const method = allById.get(id)
    if (method === undefined) continue
    const at = method.name.lastIndexOf(".")
    const key = ownerKey(moduleOf(method.source.file), method.name.slice(0, at))
    const members = declared.get(key) ?? []
    members.push({
      id,
      member: method.name.slice(at + 1),
      inTest: run.isTestFile(method.source.file),
    })
    declared.set(key, members)
  }
  for (const id of asked.classes) {
    const type = allById.get(id)
    if (type === undefined) continue
    const inTest = run.isTestFile(type.source.file)
    const nearer: IRSymbol[] = []
    for (const owner of classChain(run, type)) {
      for (const method of declared.get(ownerKey(moduleOf(owner.source.file), owner.name)) ?? []) {
        if (inTest && !method.inTest) continue
        if (nearer.some((each) => declaresMember(run, each, method.member))) continue
        holding.set(method.id, [...(holding.get(method.id) ?? []), id])
      }
      nearer.push(owner)
    }
  }
  return holding
}

function ownerKey(module: string, name: string): string {
  return `${module}\0${name}`
}

function instanceMembersNamed(
  run: ResolutionRun,
  owner: IRSymbol,
  member: string,
): readonly IRSymbol[] {
  const named = declarationsNamed(run, owner.source.file, `${owner.name}.${member}`)
  // An enum's name also holds a namespace merged into it, whose functions no value of the enum has.
  return declaresKind(owner, ENUM) ? named.filter((symbol) => symbol.kind === "method") : named
}

const ENUM: ReadonlySet<SymbolKind> = new Set(["enum"])

/**
 * The Symbols, dropped or kept, the module of a file declares under a qualified name: the file's
 * own, or those of any file of its package, as a Go method is declared apart from its type. A
 * package's files may declare one name twice, as two builds' variants of one function.
 */
function declarationsNamed(
  run: ResolutionRun,
  file: string,
  qualifiedName: string,
): readonly IRSymbol[] {
  const { table } = run
  return table.byQualifiedName.get(table.moduleOf(file))?.get(qualifiedName) ?? NO_SYMBOLS
}

const NO_SYMBOLS: readonly IRSymbol[] = []

/** The one Symbol, dropped or kept, that `declarationsNamed` finds; null for none or two. */
function declarationId(run: ResolutionRun, file: string, qualifiedName: string): SymbolId | null {
  const [only, ...others] = declarationsNamed(run, file, qualifiedName)
  return only !== undefined && others.length === 0 ? only.id : null
}

// A member the class declares hides the one it inherits, though a drop rule removed it or, as a
// field holding data, it is no Symbol at all.
function declaresMember(run: ResolutionRun, owner: IRSymbol, member: string): boolean {
  return run.classHeritages.get(owner.id)?.instanceMembers.includes(member) === true
}

function isHeldByField(member: IRSymbol): boolean {
  return member.derivedBy.some(
    (token) =>
      token === FIELD_ASSIGNED_FUNCTION_DERIVED_BY || token === CALL_ARGUMENT_FUNCTION_DERIVED_BY,
  )
}

// Not component or workspace scope: matching a type by its spelling could only find a namesake. A
// drop rule keeps a declaration out of `resolved`, not out of what its name means or what it inherits.
export function boundType(ctx: ResolveTargetContext, type: string): IRSymbol | null {
  const declaration = boundDeclaration(ctx, type)
  if (declaration === null) return null
  return isValueType(declaration) || declaresKind(declaration, IMPLEMENTED_KINDS)
    ? declaration
    : null
}

// A container's token is a value, a `const` or a class, which a name binds as it binds a type.
function boundDeclarationWhere(
  run: ResolutionRun,
  declaration: IRSymbol,
  name: string,
): IRSymbol | null {
  return boundDeclaration(
    {
      run,
      caller: declaration,
      target: name,
      imports: importsReadBy(run, declaration),
      parameterNames: EMPTY_NAME_SET,
    },
    name,
  )
}

function boundDeclaration(ctx: ResolveTargetContext, name: string): IRSymbol | null {
  const [head, ...tail] = splitTargetSegments(name)
  if (head === undefined) return null
  const typeCtx = {
    ...ctx,
    target: name,
    reachable: ctx.run.table.allById,
    readsType: true as const,
  }
  const bound = resolveBoundHead(typeCtx, head, tail, newTrace())
  return bound?.hit == null ? null : (ctx.run.table.allById.get(bound.hit.id) ?? null)
}

/** The class or enum a call's receiver names: `Repo` of `Repo.create()`. */
export function classNamedByReceiver(ctx: ResolveTargetContext): IRSymbol | null {
  const receiver = splitTargetSegments(ctx.target).slice(0, -1)
  const [head] = receiver
  if (head === undefined || ctx.localHead === true || ctx.parameterNames.has(head)) return null
  const bound = boundType(ctx, receiver.join("."))
  return isValueType(bound) ? bound : null
}

export function boundTypeWhere(
  run: ResolutionRun,
  declaration: IRSymbol,
  type: string,
): IRSymbol | null {
  return boundType(
    {
      run,
      caller: declaration,
      target: type,
      imports: importsReadBy(run, declaration),
      parameterNames: EMPTY_NAME_SET,
    },
    type,
  )
}

function boundClass(ctx: ResolveTargetContext, type: string): IRSymbol | null {
  const bound = boundType(ctx, type)
  return bound?.kind === "class" ? bound : null
}

// The class's own file binds the name it extends, by its declarations and its imports.
function superclassOf(run: ResolutionRun, owner: IRSymbol): IRSymbol | null {
  const superclass = run.classHeritages.get(owner.id)?.superclass
  if (superclass === undefined) return null
  const bound = boundTypeWhere(run, owner, superclass)
  return bound?.kind === "class" ? bound : null
}

interface BoundHead {
  hit: ResolutionHit | null
  /**
   * The bare specifier of the package the head is an export of, which component and workspace
   * scope could find only a namesake of.
   */
  foreign?: string
}

const NO_MEMBER: BoundHead = { hit: null }

// An import the caller makes in its own scope hides what the module declares, but not from a type:
// plugins name one as the module reads it. Among the module's own names, `const { x } =
// require("./m")` declares `x` only as the import's alias, so the import answers first, while an
// import on another line, like `import type { X }` beside `const X`, binds the type alone.
function resolveBoundHead(
  ctx: ResolveTargetContext,
  head: string,
  tail: readonly string[],
  trace: ResolutionTrace,
): BoundHead | null {
  const bindsItself = (edge: ImportEdge) =>
    edge.bindsIn !== undefined && importBindsLocal(edge, head)
  if (ctx.readsType !== true && ctx.imports.some(bindsItself)) {
    return resolveInOwnImports(ctx, head, tail, trace)
  }
  if (!declaredByItsImport(ctx, head)) {
    const declared = resolveInFileScope(ctx, head, tail, trace)
    if (declared !== null) return declared
    const imported = resolveInImportScope(ctx, head, tail, trace)
    return ctx.imports.some((edge) => edge.loaded === true && importBindsLocal(edge, head))
      ? answerOfLoaded(imported)
      : imported
  }
  const imported = resolveInImportScope(ctx, head, tail, trace)
  if (imported?.hit != null) return imported
  return resolveInFileScope(ctx, head, tail, trace) ?? answerOfLoaded(imported)
}

// What `require()` gives back is `module.exports`, whose members its module need not declare at its
// top level, so a member the import does not find in a workspace module is left to the later scopes.
// A package's export has no namesake there to find.
function answerOfLoaded(imported: BoundHead | null): BoundHead | null {
  if (imported === null || imported.hit !== null) return imported
  return imported.foreign === undefined ? null : imported
}

// An import in the caller's own scope hides what the module declares under the name, kept or
// dropped, which component and workspace scope would find again.
function resolveInOwnImports(
  ctx: ResolveTargetContext,
  head: string,
  tail: readonly string[],
  trace: ResolutionTrace,
): BoundHead | null {
  const imported = resolveInImportScope(ctx, head, tail, trace)
  if (imported !== null) return imported
  const { table } = ctx.run
  const module = table.moduleOf(ctx.caller.source.file)
  return table.declaredByModule.get(module)?.has(head) === true ? NO_MEMBER : null
}

function declaredByItsImport(ctx: ResolveTargetContext, head: string): boolean {
  const table = ctx.run.table
  const declared = table.topLevelByModule.get(table.moduleOf(ctx.caller.source.file))?.get(head)
  if (declared === undefined) return false
  return ctx.imports.some(
    (edge) =>
      importBindsLocal(edge, head) &&
      declared.some(({ source }) => source.startLine <= edge.line && edge.line <= source.endLine),
  )
}

function resolveInFileScope(
  ctx: ResolveTargetContext,
  head: string,
  tail: readonly string[],
  trace: ResolutionTrace,
): BoundHead | null {
  const file = ctx.caller.source.file
  const owned = ownsMembers(ctx, file, head)
  // An interface or a type alias is dropped as a data shape, which keeps it out of `resolved`, not
  // out of what its name means.
  const { table } = ctx.run
  const scope = ctx.readsType === true ? table.declaredByModule : table.topLevelByModule
  const declared = scope.get(table.moduleOf(file))?.get(head)
  if (declared !== undefined) {
    const anchor = soleCandidate(declared, trace)
    if (anchor === null) return null
    if (tail.length === 0) return { hit: { id: anchor.id, confidence: "high" } }
  } else if (!owned) {
    const id = assignedMemberId(ctx, file, head, tail, trace)
    return id === null ? null : { hit: { id, confidence: "high" } }
  }
  const id = memberId(ctx, file, head, tail, trace)
  if (id !== null) return { hit: { id, confidence: "high" } }
  return owned ? NO_MEMBER : null
}

// `exports.parse()` calls what the file assigned there, though nothing in it declares `exports` and
// the assignment may name the Symbol by another of its targets: `res.parse = exports.parse = …`.
function assignedMemberId(
  ctx: ResolveTargetContext,
  file: string,
  head: string,
  tail: readonly string[],
  trace: ResolutionTrace,
): SymbolId | null {
  const { table } = ctx.run
  const module = table.moduleOf(file)
  const declared = table.byQualifiedName.get(module)
  const isAssigned = (name: string) => declared?.get(name)?.some(isAssignedMember) === true
  const segments = [head, ...tail]
  const deepest = Math.min(segments.length, table.nameDepthByModule.get(module) ?? 0)
  for (let length = 2; length <= deepest; length++) {
    if (isAssigned(segments.slice(0, length).join("."))) {
      return memberId(ctx, file, head, tail, trace)
    }
  }
  const [name, ...rest] = pathWithinExports(segments) ?? []
  if (name === undefined) return null
  const holders = (table.exportsByModule.get(module)?.get(name) ?? []).filter(isAssigned)
  const reached = new Set(
    holders.flatMap((holder) => memberId(ctx, file, holder, rest, trace) ?? []),
  )
  const [only, ...others] = reached
  if (only === undefined || others.length === 0) return only ?? null
  for (const id of reached) trace.ambiguousCandidates.add(id)
  return null
}

function ownsMembers(ctx: ResolveTargetContext, file: string, name: string): boolean {
  const { table } = ctx.run
  return table.memberOwnersByModule.get(table.moduleOf(file))?.has(name) === true
}

// Two of a package's files that declare the name, each for another build, leave it ambiguous.
function memberId(
  ctx: ResolveTargetContext,
  file: string,
  first: string,
  tail: readonly string[],
  trace?: ResolutionTrace,
): SymbolId | null {
  const { table } = ctx.run
  if (tail.length >= (table.nameDepthByModule.get(table.moduleOf(file)) ?? 0)) return null
  const reachable = ctx.reachable ?? table.keptSymbolIds
  const reached = (qualifiedName: string) =>
    declarationsNamed(ctx.run, file, qualifiedName).filter((symbol) => reachable.has(symbol.id))
  let qualifiedName = first
  for (const segment of tail) {
    const staticName = `${qualifiedName}::${segment}`
    qualifiedName = reached(staticName).length === 0 ? `${qualifiedName}.${segment}` : staticName
  }
  const [only, ...others] = reached(qualifiedName)
  if (only === undefined) return null
  if (others.length === 0) return only.id
  for (const symbol of [only, ...others]) trace?.ambiguousCandidates.add(symbol.id)
  return null
}

function resolveInImportScope(
  ctx: ResolveTargetContext,
  head: string,
  tail: readonly string[],
  trace: ResolutionTrace,
): BoundHead | null {
  const imported = importedNamesOf(ctx, head, tail)
  // A type-only import binds the head to no value, so nothing past it can be what the call runs.
  if (imported.typeOnly && imported.names.length === 0) return NO_MEMBER
  const renamed = imported.renamed
  let conflicting = false
  const names = imported.names.flatMap((entry) => {
    const reached = declarationsOf(ctx, entry, trace)
    if (reached === null) conflicting = true
    return reached ?? []
  })
  // A member only some of the disagreeing declarations hold would otherwise pick one of them.
  if (conflicting) return NO_MEMBER
  // By Symbol id: whether every way the import reaches it passes a guess.
  const candidates = new Map<SymbolId, boolean>()
  for (const { file, name, rest, guessed } of names) {
    const id = memberId(ctx, file, name, rest, trace)
    if (id !== null) candidates.set(id, guessed && candidates.get(id) !== false)
  }
  const [only, ...others] = candidates.keys()
  if (only !== undefined && others.length === 0) {
    return { hit: { id: only, confidence: candidates.get(only) === true ? "medium" : "high" } }
  }
  // A name two statements bind, as a module binding it again does, reaches here with candidates as
  // well: a package's export stands only where neither reaches a declaration.
  if (imported.foreign !== null && candidates.size === 0) {
    return { hit: null, foreign: imported.foreign }
  }
  for (const id of candidates.keys()) trace.ambiguousCandidates.add(id)
  // Under an alias, or a default or namespace import, the target never spells the declaration's
  // name, so the import binds the head even where the module does not declare it.
  const bound = renamed || names.some(({ file, name }) => ownsMembers(ctx, file, name))
  return bound ? NO_MEMBER : null
}

interface ImportedName {
  file: string
  name: string
  rest: readonly string[]
  /** The way to `file` passes a guess at the sources of a package's built output. */
  guessed: boolean
}

interface ImportedNames {
  names: ImportedName[]
  renamed: boolean
  /**
   * A bare specifier that reaches no file the scan read and names no workspace package, so the head
   * is a package's export, whatever the workspace declares under the same name.
   */
  foreign: string | null
  /** A type-only import binds the head where the target reads a value. */
  typeOnly: boolean
}

function importedNamesOf(
  ctx: ResolveTargetContext,
  head: string,
  tail: readonly string[],
): ImportedNames {
  const names: ImportedName[] = []
  let renamed = false
  let foreign: string | null = null
  let typeOnly = false
  for (const edge of ctx.imports) {
    if (edge.dynamic) continue
    if (ctx.readsType !== true && edge.typeOnlyLocals?.includes(head) === true) {
      typeOnly ||= importBindsLocal(edge, head)
      continue
    }

    if (edge.symbols === "*") {
      const past = pastNamespaceBinding(edge, [head, ...tail])
      if (past === null) continue
      const named = namedReadingOf(ctx.imports, edge, head)
      if (named !== null && !submoduleStands(ctx, named, edge)) continue
      renamed = true
      const target = importTargetOf(ctx, edge)
      if (target === null) continue
      const { file, guessed } = target
      if (exportsOf(ctx.run).bindsAssignment(ctx.caller.language, file, past)) {
        names.push({ file, name: EXPORT_ASSIGNMENT_NAME, rest: past, guessed })
        continue
      }
      const [first, ...rest] = past
      if (first !== undefined) names.push({ file, name: first, rest, guessed })
      continue
    }

    for (const raw of edge.symbols) {
      const { imported, local } = splitAliasedImportName(raw)
      if (local !== head) continue
      const whole = ctx.imports.find((other) => isSubmoduleReading(other, edge, head))
      if (whole !== undefined && submoduleStands(ctx, { edge, imported }, whole)) continue
      if (imported !== local) renamed = true
      const target = importTargetOf(ctx, edge)
      if (target !== null) names.push({ ...target, name: imported, rest: tail })
      else if (foreign === null && isForeignSpecifier(ctx.run, ctx.caller.language, edge.source)) {
        foreign = edge.source
      }
    }
  }
  return { names, renamed, foreign, typeOnly }
}

interface NamedReading {
  readonly edge: ImportEdge
  readonly imported: string
}

// The named edge whose statement reads `local` as the submodule `whole` binds as well.
function namedReadingOf(
  edges: readonly ImportEdge[],
  whole: ImportEdge,
  local: string,
): NamedReading | null {
  for (const edge of edges) {
    if (edge.symbols === "*" || !isSubmoduleReading(whole, edge, local)) continue
    for (const raw of edge.symbols) {
      const binding = splitAliasedImportName(raw)
      if (binding.local === local) return { edge, imported: binding.imported }
    }
  }
  return null
}

// Of a statement's two readings of a name, the submodule is the name where it is a workspace module
// and the named import reaches no declaration of it.
function submoduleStands(
  ctx: ResolveTargetContext,
  named: NamedReading,
  whole: ImportEdge,
): boolean {
  if (importTargetOf(ctx, whole) === null) return false
  const module = importTargetOf(ctx, named.edge)
  if (module === null) return true
  return (
    exportsOf(ctx.run).answerFor(ctx.caller.language, module.file, named.imported).kind === "none"
  )
}

// A workspace package whose manifest names only files the scan did not read, such as built output,
// is still the workspace's, and its Symbols are found by name. That the language maps a specifier
// says nothing of whose it is, since `baseUrl` maps every bare specifier.
function isForeignSpecifier(run: ResolutionRun, language: string, specifier: string): boolean {
  if (isRelativeSpecifier(specifier)) return false
  if (!namesWorkspacePackages(layoutOf(run.layouts, language))) return true
  const name = packageName(specifier)
  return name !== null && !run.workspacePackageNames.has(name)
}

/** Whether a bare specifier names one of the workspace's packages, or a subpath of one. */
export function isWorkspaceSpecifier(
  run: ResolutionRun,
  language: string,
  specifier: string,
): boolean {
  if (!namesWorkspacePackages(layoutOf(run.layouts, language))) return false
  const name = packageName(specifier)
  return name !== null && run.workspacePackageNames.has(name)
}

function importTargetOf(ctx: ResolveTargetContext, edge: ImportEdge): SpecifierTarget | null {
  return specifierTargetOf(ctx.run, ctx.caller.language, ctx.caller.source.file, edge.source)
}

function specifierTargetOf(
  run: ResolutionRun,
  language: string,
  fromFile: string,
  specifier: string,
): SpecifierTarget | null {
  if (!isRelativeSpecifier(specifier)) return mappedTargetOf(run, language, fromFile, specifier)
  const file = relativeTargetOf(run, language, fromFile, specifier)
  return file === null ? null : { file, guessed: false }
}

export function importReachOf(run: ResolutionRun): ImportReach {
  return new ImportReach({
    importsByFile: run.importsByFile,
    targetOf: (language, file, specifier) => specifierTargetOf(run, language, file, specifier),
  })
}

/**
 * The declarations an imported name reaches through its module's re-exports, or null where star
 * exports disagree on it, whose declarations go to the trace.
 */
function declarationsOf(
  ctx: ResolveTargetContext,
  entry: ImportedName,
  trace: ResolutionTrace,
): ImportedName[] | null {
  let { file, name, rest, guessed } = entry
  const assigned = new Set<string>()
  for (;;) {
    const answer = exportsOf(ctx.run).answerFor(ctx.caller.language, file, name)
    if ("guessed" in answer) guessed = true
    switch (answer.kind) {
      case "declared":
        return answer.sites.map((site) => ({ file: site.file, name: site.name, rest, guessed }))
      case "conflict":
        trace.conflictingExport = true
        for (const site of answer.sites) {
          const id = memberId(ctx, site.file, site.name, [])
          if (id !== null) trace.ambiguousCandidates.add(id)
        }
        return null
      case "outside":
        trace.reexportedFromOutside = true
        return []
      case "none":
        return name === DEFAULT_EXPORT_NAME || name === EXPORT_ASSIGNMENT_NAME
          ? []
          : [{ file, name, rest, guessed }]
      case "namespace": {
        if (exportsOf(ctx.run).bindsAssignment(ctx.caller.language, answer.file, rest)) {
          // Two modules that each `export =` the other bind nothing either could call.
          if (assigned.has(answer.file)) return []
          assigned.add(answer.file)
          file = answer.file
          name = EXPORT_ASSIGNMENT_NAME
          continue
        }
        const [member, ...more] = rest
        if (member === undefined) return []
        file = answer.file
        name = member
        rest = more
      }
    }
  }
}

/** What each module exports to whoever imports it, over the files a scan did not lose. */
export function publishedExportsOf(
  run: ResolutionRun,
  lost: ReadonlySet<string>,
  reading: Exclude<ExportReading, "calls">,
): ModuleExports {
  const sources = exportSourcesOf(run)
  return new ModuleExports(
    {
      ...sources,
      targetOf: (language, file, specifier) => {
        const target = sources.targetOf(language, file, specifier)
        return target === null || lost.has(target.file) ? null : target
      },
    },
    reading,
  )
}

function exportsOf(run: ResolutionRun): ModuleExports {
  run.moduleExports ??= new ModuleExports(exportSourcesOf(run), "calls")
  return run.moduleExports
}

function exportSourcesOf(run: ResolutionRun): ModuleExportSources {
  return {
    table: run.table,
    importsByFile: run.importsByFile,
    exportedNames: run.exportedNames,
    targetOf: (language, file, specifier) => specifierTargetOf(run, language, file, specifier),
    isWorkspacePackage: (language, specifier) => isWorkspaceSpecifier(run, language, specifier),
  }
}

const NO_FILES: ReadonlySet<string> = new Set()

/** The first path a bare specifier maps to that is a file the scan read in the file's language. */
export function mappedTargetOf(
  run: ResolutionRun,
  language: string,
  fromFile: string,
  specifier: string,
): SpecifierTarget | null {
  const mapped = run.specifierPaths.get(fromFile)?.get(specifier)
  if (mapped === undefined) return null
  const key = `${language}\0${fromFile}\0${specifier}`
  const cached = run.mappedTargets.get(key)
  if (cached !== undefined) return cached
  const knownFiles = run.table.importableFilesByLanguage.get(language) ?? NO_FILES
  const probe = (paths: readonly string[]): string | null => {
    for (const path of paths) {
      const resolved = resolveRelativeSpecifier({
        fromDirectory: "",
        specifier: path,
        layout: layoutOf(run.layouts, language),
        knownFiles,
      })
      if (resolved !== null) return resolved
    }
    return null
  }
  const vouched = probe(mapped.paths)
  const guessed = vouched === null ? probe(mapped.guessed ?? []) : null
  const target =
    vouched !== null
      ? { file: vouched, guessed: false }
      : guessed !== null
        ? { file: guessed, guessed: true }
        : null
  run.mappedTargets.set(key, target)
  return target
}

function relativeTargetOf(
  run: ResolutionRun,
  language: string,
  fromFile: string,
  specifier: string,
): string | null {
  const fromDirectory = dirname(fromFile)
  // Neither a language id nor a path holds NUL and the specifier comes last: the key splits one way.
  const key = `${language}\0${fromDirectory}\0${specifier}`
  const cached = run.relativeTargets.get(key)
  if (cached !== undefined) return cached
  const knownFiles = run.table.importableFilesByLanguage.get(language)
  const resolved =
    knownFiles === undefined
      ? null
      : resolveRelativeSpecifier({
          fromDirectory,
          specifier,
          layout: layoutOf(run.layouts, language),
          knownFiles,
        })
  run.relativeTargets.set(key, resolved)
  return resolved
}

function resolveInComponentScope(
  ctx: ResolveTargetContext,
  trace: ResolutionTrace,
): ResolutionHit | null {
  const perComponent = ctx.run.table.byComponent
    .get(ctx.caller.language)
    ?.get(componentKeyOf(ctx.caller.component))
  const hit = soleCandidate(perComponent?.get(unassertedTarget(ctx.target)), trace)
  return hit === null ? null : { id: hit.id, confidence: "medium", bySpelling: true }
}

function hasNamesake(ctx: ResolveTargetContext): boolean {
  const named = ctx.run.table.byWorkspace
    .get(ctx.caller.language)
    ?.get(unassertedTarget(ctx.target))
  return (named?.length ?? 0) > 0
}

function resolveInWorkspaceScope(
  ctx: ResolveTargetContext,
  trace: ResolutionTrace,
): ResolutionHit | null {
  const perName = ctx.run.table.byWorkspace.get(ctx.caller.language)
  const hit = soleCandidate(perName?.get(unassertedTarget(ctx.target)), trace)
  return hit === null ? null : { id: hit.id, confidence: "low", bySpelling: true }
}

function soleCandidate(
  bucket: readonly IRSymbol[] | undefined,
  trace: ResolutionTrace,
): IRSymbol | null {
  if (bucket === undefined) return null
  if (bucket.length !== 1) {
    for (const symbol of bucket) trace.ambiguousCandidates.add(symbol.id)
    return null
  }
  return bucket[0] ?? null
}

// A target keeps the non-null assertions it was written with, which change nothing a name binds.
export function splitTargetSegments(target: string): string[] {
  return unassertedTarget(target)
    .split(".")
    .filter((s) => s.length > 0)
}

function unassertedTarget(target: string): string {
  return target.replace(NON_NULL_ASSERTIONS, "")
}

const NON_NULL_ASSERTIONS = /!+(?=\.|$)/g
