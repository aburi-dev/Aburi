import {
  ABSTRACT_DECLARATION_DERIVED_BY,
  CALL_ARGUMENT_FUNCTION_DERIVED_BY,
  type Confidence,
  FIELD_ASSIGNED_FUNCTION_DERIVED_BY,
  type ImportEdge,
  type Symbol as IRSymbol,
  isSubmoduleReading,
  type SymbolId,
} from "@aburi/types"
import type {
  ClassHeritages,
  DeclaredInterfaces,
  Injections,
  Providers,
  ValueTypes,
} from "./call-site"
import { IMPLEMENTED_KINDS, Implementers, soleImplementation } from "./callgraph-dispatch"
import { componentKeyOf, isAssignedMember, type SymbolTable } from "./callgraph-index"
import { ContainerRegistrations } from "./callgraph-injection"
import {
  dirname,
  isRelativeSpecifier,
  layoutOf,
  type MappedSpecifier,
  type ModuleLayouts,
  namesWorkspacePackages,
  resolveRelativeSpecifier,
} from "./callgraph-specifier"
import { packageName } from "./component-manifest"
import { DEFAULT_EXPORT_QNAME } from "./id"
import {
  DEFAULT_EXPORT_NAME,
  EXPORT_ASSIGNMENT_NAME,
  importBindsLocal,
  importsSeenBy,
  pastNamespaceBinding,
  reexportsAny,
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
  /** By language, file and name: where a module's export of the name is declared. */
  exportAnswers: Map<string, ExportAnswer>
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
  return resolveThroughValueOf(ctx, boundType(ctx, type), trace)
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
  if (head === undefined) return null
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
  if (VALUE_KINDS.has(type.kind)) return instanceMemberOf(ctx.run, type, member, trace)
  return implementedMemberOf(ctx.run, type, member, ctx.caller, trace)
}

// The kinds whose own declaration lists what a value of them is called with.
const VALUE_KINDS: ReadonlySet<string> = new Set(["class", "enum"])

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

function instanceMembersNamed(
  run: ResolutionRun,
  owner: IRSymbol,
  member: string,
): readonly IRSymbol[] {
  const named = declarationsNamed(run, owner.source.file, `${owner.name}.${member}`)
  // An enum's name also holds a namespace merged into it, whose functions no value of the enum has.
  return owner.kind === "enum" ? named.filter((symbol) => symbol.kind === "method") : named
}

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
  return VALUE_KINDS.has(declaration.kind) || IMPLEMENTED_KINDS.has(declaration.kind)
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

// `const { x } = require("./m")` declares `x` only as the import's alias, so the import answers
// first. An import on another line, like `import type { X }` beside `const X`, binds the type
// alone, so file scope stays first.
function resolveBoundHead(
  ctx: ResolveTargetContext,
  head: string,
  tail: readonly string[],
  trace: ResolutionTrace,
): BoundHead | null {
  if (!declaredByItsImport(ctx, head)) {
    return (
      resolveInFileScope(ctx, head, tail, trace) ?? resolveInImportScope(ctx, head, tail, trace)
    )
  }
  const imported = resolveInImportScope(ctx, head, tail, trace)
  if (imported?.hit != null) return imported
  // What `require()` gives back is `module.exports`, whose members its module need not declare at
  // its top level, so a member the import does not find in a workspace module is left to the
  // later scopes. A package's export has no namesake there to find.
  const declared = resolveInFileScope(ctx, head, tail, trace)
  return imported?.foreign === undefined ? declared : (declared ?? imported)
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

// `exports.parse()` calls what the file assigned there, though nothing in it declares `exports`.
function assignedMemberId(
  ctx: ResolveTargetContext,
  file: string,
  head: string,
  tail: readonly string[],
  trace: ResolutionTrace,
): SymbolId | null {
  const { table } = ctx.run
  const declared = table.byQualifiedName.get(table.moduleOf(file))
  const assigned = tail.some((_segment, index) => {
    const path = [head, ...tail.slice(0, index + 1)].join(".")
    return declared?.get(path)?.some(isAssignedMember) === true
  })
  return assigned ? memberId(ctx, file, head, tail, trace) : null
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
  const reachable = ctx.reachable ?? ctx.run.table.keptSymbolIds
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
      if (bindsExportAssignment(ctx.run, file, past)) {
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
  return exportAnswerOf(ctx.run, ctx.caller.language, module.file, named.imported).kind === "none"
}

/**
 * Whether a whole-module binding, called through `path`, is the value the module exports with
 * `export =`, whether or not that value can be followed. CommonJS may export names beside it, and
 * `path` may start with one of them.
 */
function bindsExportAssignment(run: ResolutionRun, file: string, path: readonly string[]): boolean {
  const { table } = run
  const exported = table.exportsByModule.get(table.moduleOf(file))
  const [member] = path
  if (member !== undefined && exported?.has(member) === true) return false
  if (exported?.has(EXPORT_ASSIGNMENT_NAME) === true) return true
  return (run.importsByFile.get(file) ?? []).some(
    (edge) =>
      !edge.dynamic && edge.reexports?.some((entry) => entry.exported === EXPORT_ASSIGNMENT_NAME),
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

/** The file a specifier leads to, and whether it was reached by a guess (`MappedSpecifier`). */
export interface SpecifierTarget {
  readonly file: string
  readonly guessed: boolean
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

/**
 * The file, each file its imports name, of any kind, and the modules those re-export from through
 * any chain of re-exports, since a barrel hands on what they declare.
 */
export function filesReachedFrom(run: ResolutionRun, language: string, file: string): Set<string> {
  const reached = new Set([file])
  const pending: string[] = []
  const follow = (from: string, edge: ImportEdge): void => {
    const target = specifierTargetOf(run, language, from, edge.source)?.file
    if (target === undefined || reached.has(target)) return
    reached.add(target)
    pending.push(target)
  }
  for (const edge of run.importsByFile.get(file) ?? []) follow(file, edge)
  for (let from = pending.pop(); from !== undefined; from = pending.pop()) {
    for (const edge of run.importsByFile.get(from) ?? []) if (reexportsAny(edge)) follow(from, edge)
  }
  return reached
}

/**
 * Where a module's export of a name is declared: in the module, or where its re-exports lead.
 * `declared` holds one site, or each default export of a module declaring several; `conflict`
 * holds the declarations star exports disagree on; `namespace` is a module exported whole under
 * the name; `outside` is a chain that left the workspace. `guessed` marks one whose re-exports
 * reached it through a guess at the sources of a package's built output.
 */
export type ExportAnswer =
  | {
      readonly kind: "declared"
      readonly sites: readonly ExportSite[]
      readonly guessed?: true
    }
  | { readonly kind: "conflict"; readonly sites: readonly ExportSite[] }
  | { readonly kind: "namespace"; readonly file: string; readonly guessed?: true }
  | { readonly kind: "outside" }
  | { readonly kind: "none" }

interface ExportSite {
  readonly file: string
  readonly name: string
}

const NO_ANSWER: ExportAnswer = { kind: "none" }
const OUTSIDE: ExportAnswer = { kind: "outside" }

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
    const answer = exportAnswerOf(ctx.run, ctx.caller.language, file, name)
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
        if (bindsExportAssignment(ctx.run, answer.file, rest)) {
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

function exportAnswerOf(
  run: ResolutionRun,
  language: string,
  file: string,
  name: string,
): ExportAnswer {
  return answerExport(run, language, file, name, new Set()).answer
}

interface Answered {
  readonly answer: ExportAnswer
  /** False when a cycle cut the search short, so the answer holds for this search alone. */
  readonly whole: boolean
}

function answerExport(
  run: ResolutionRun,
  language: string,
  file: string,
  name: string,
  visited: Set<string>,
): Answered {
  // Neither a language id nor a path holds NUL, and the name comes last: the key splits one way.
  const key = `${language}\0${file}\0${name}`
  const cached = run.exportAnswers.get(key)
  if (cached !== undefined) return { answer: cached, whole: true }
  // What a revisit could find, the first visit found and handed up to the search's answer, so
  // each module and name is asked once per search however many paths lead to it.
  if (visited.has(key)) return { answer: NO_ANSWER, whole: false }
  visited.add(key)
  const answered = searchExport(run, language, file, name, visited)
  if (answered.whole) run.exportAnswers.set(key, answered.answer)
  return answered
}

function searchExport(
  run: ResolutionRun,
  language: string,
  file: string,
  name: string,
  visited: Set<string>,
): Answered {
  const declared = declaredExport(run.table, file, name)
  if (declared !== null) return { answer: declared, whole: true }
  const edges = (run.importsByFile.get(file) ?? []).filter((edge) => !edge.dynamic)
  // A language may re-export one name through two edges, as Python reads `from a import b` both
  // as a name `a` declares and as the submodule `a.b`: the first that leads to an answer gives it.
  let unanswered: Answered | null = null
  for (const edge of edges) {
    const reexport = edge.reexports?.find((entry) => entry.exported === name)
    if (reexport === undefined) continue
    const answered = reexportAnswer(run, language, file, edge.source, reexport.imported, visited)
    if (answered.answer.kind !== "none" && answered.answer.kind !== "outside") return answered
    unanswered ??= answered
  }
  if (unanswered !== null) return unanswered
  // The default export of a module that writes `export =` is that value, as `esModuleInterop` has it.
  if (name === DEFAULT_EXPORT_NAME) {
    return answerExport(run, language, file, EXPORT_ASSIGNMENT_NAME, visited)
  }
  // `export *` passes on neither.
  if (name === EXPORT_ASSIGNMENT_NAME) return { answer: NO_ANSWER, whole: true }
  return starExport(run, language, file, name, edges, visited)
}

function reexportAnswer(
  run: ResolutionRun,
  language: string,
  file: string,
  source: string,
  imported: string,
  visited: Set<string>,
): Answered {
  const target = specifierTargetOf(run, language, file, source)
  if (target === null) {
    return { answer: isRelativeSpecifier(source) ? NO_ANSWER : OUTSIDE, whole: true }
  }
  if (imported === NAMESPACE_EXPORT) {
    return {
      answer: withGuess({ kind: "namespace", file: target.file }, target.guessed),
      whole: true,
    }
  }
  const answered = answerExport(run, language, target.file, imported, visited)
  return { answer: withGuess(answered.answer, target.guessed), whole: answered.whole }
}

function starExport(
  run: ResolutionRun,
  language: string,
  file: string,
  name: string,
  edges: readonly ImportEdge[],
  visited: Set<string>,
): Answered {
  const found: ExportAnswer[] = []
  let outside = false
  let whole = true
  for (const edge of edges) {
    if (edge.reexportsAll !== true) continue
    const target = specifierTargetOf(run, language, file, edge.source)
    if (target === null) {
      outside ||= !isRelativeSpecifier(edge.source)
      continue
    }
    const answered = answerExport(run, language, target.file, name, visited)
    whole &&= answered.whole
    if (answered.answer.kind === "outside") outside = true
    else if (answered.answer.kind !== "none") found.push(withGuess(answered.answer, target.guessed))
  }
  const [only, ...others] = distinctAnswers(found)
  if (only === undefined) return { answer: outside ? OUTSIDE : NO_ANSWER, whole }
  if (others.length === 0) return { answer: only, whole }
  const sites = [only, ...others].flatMap((answer) => ("sites" in answer ? answer.sites : []))
  return { answer: { kind: "conflict", sites }, whole }
}

// Two star exports of one module, or of two barrels over it, agree. Where only one of them passes
// a guess, the other vouches for the answer.
function distinctAnswers(answers: readonly ExportAnswer[]): ExportAnswer[] {
  const byKey = new Map<string, ExportAnswer>()
  for (const answer of answers) {
    const key =
      "sites" in answer
        ? `${answer.kind}\0${answer.sites.map((site) => `${site.file}\0${site.name}`).join("\n")}`
        : answer.kind === "namespace"
          ? `*\0${answer.file}`
          : answer.kind
    const kept = byKey.get(key)
    if (kept === undefined || ("guessed" in kept && !("guessed" in answer))) byKey.set(key, answer)
  }
  return [...byKey.values()]
}

function withGuess(answer: ExportAnswer, guessed: boolean): ExportAnswer {
  if (!guessed || "guessed" in answer) return answer
  return answer.kind === "declared" || answer.kind === "namespace"
    ? { ...answer, guessed: true }
    : answer
}

const NAMESPACE_EXPORT = "*"

function declaredExport(table: SymbolTable, file: string, name: string): ExportAnswer | null {
  // `export { stringType as string }` exports the declaration under the clause's name, which a
  // declaration of that name, if the module has one, does not then hold.
  const exported =
    name === DEFAULT_EXPORT_NAME
      ? defaultExportsOf(table, file)
      : (table.exportsByModule.get(table.moduleOf(file))?.get(name) ?? [])
  if (exported.length > 0) {
    return { kind: "declared", sites: exported.map((declared) => ({ file, name: declared })) }
  }
  if (name === DEFAULT_EXPORT_NAME || name === EXPORT_ASSIGNMENT_NAME) return null
  const module = table.moduleOf(file)
  const declares =
    table.topLevelByModule.get(module)?.has(name) === true ||
    table.memberOwnersByModule.get(module)?.has(name) === true
  return declares ? { kind: "declared", sites: [{ file, name }] } : null
}

// The file's `<default>` is its default export whatever export token it carries, or none.
function defaultExportsOf(table: SymbolTable, file: string): readonly string[] {
  const module = table.moduleOf(file)
  const exported = table.exportsByModule.get(module)?.get(DEFAULT_EXPORT_NAME) ?? []
  if (exported.includes(DEFAULT_EXPORT_QNAME)) return exported
  if (table.topLevelByModule.get(module)?.has(DEFAULT_EXPORT_QNAME) !== true) return exported
  return [...exported, DEFAULT_EXPORT_QNAME]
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
  return hit === null ? null : { id: hit.id, confidence: "medium" }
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
  return hit === null ? null : { id: hit.id, confidence: "low" }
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
