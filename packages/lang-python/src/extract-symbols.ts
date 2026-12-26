import {
  compareBy,
  compareCodeUnit,
  type Descent,
  descend,
  MODULE_SCOPE_QNAME,
  makeLanguageId,
  makeSymbolId,
} from "@aburi/core"
import { sourceRange, throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import {
  ABSTRACT_DECLARATION_DERIVED_BY,
  ACCESSOR_DERIVED_BY,
  type Decorator,
  type ExtractionContext,
  type LanguageId,
  type MergedDeclaration,
  type SymbolCandidate,
  type SymbolId,
  type SymbolKind,
  type Visibility,
} from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { constructedClassOf, namedTypeOf } from "./annotations"
import { definitionOf, dottedName, isPlaceholder, statementsOf, targetsWithin } from "./ast"
import { callSiteOf } from "./calls"
import { canonicalText } from "./canonical-text"
import { classInfoOf, writtenBaseNames } from "./classes"
import {
  assignedNames,
  assignedValueOfStatement,
  assignmentOf,
  assignmentTargets,
  blocksOf,
  EXPORT_LIST,
  exportListEdit,
  holdsValue,
} from "./declarations"
import { readDecorators } from "./decorators"
import { readExportList } from "./export-list"
import {
  boundAsAtModule,
  importOf,
  lookupName,
  parameterName,
  receiverParameter,
  scopesOf,
} from "./scopes"
import { buildSignature, isAsync, returnedValueOf, yieldsIn } from "./signature"

export const PYTHON_LANGUAGE_ID: LanguageId = makeLanguageId("py")

export function makePySymbolId(file: string, qname: string): SymbolId {
  return makeSymbolId({ language: PYTHON_LANGUAGE_ID, file, qualifiedName: qname })
}

/** Every rationale this plugin writes, under the prefix its manifest declares. */
export const PYTHON_DERIVED_BY = {
  function: "python:function-definition",
  class: "python:class-definition",
  method: "python:method-definition",
  staticMethod: "python:static-method",
  classMethod: "python:class-method",
  property: "python:property",
  overload: "python:overload",
  lambda: "python:lambda-assignment",
  assignment: "python:assignment",
  annotatedAssignment: "python:annotated-assignment",
  unpackedAssignment: "python:unpacked-assignment",
  typeAlias: "python:type-alias",
  protocol: "python:protocol",
  typedDict: "python:typed-dict",
  enum: "python:enum",
  merged: "python:declaration-merged",
  moduleScope: "python:module-scope",
} as const

export function extractSymbols(tree: Tree, ctx: ExtractionContext): SymbolCandidate<Node>[] {
  const root = tree.rootNode
  const file: FileState = {
    ctx,
    exportList: readExportList(root),
    sink: new DeclarationSink(),
    moduleStatements: [],
  }
  descend(visitModuleBlock(root, false, file))
  const moduleScope = moduleScopeCandidate(file.moduleStatements, ctx)
  if (moduleScope !== null) file.sink.add(moduleScope, null)
  return file.sink.list()
}

interface FileState {
  readonly ctx: ExtractionContext
  readonly exportList: ReadonlySet<string> | null
  readonly sink: DeclarationSink
  readonly moduleStatements: Node[]
}

interface Owner {
  readonly qname: string
}

function* visitModuleBlock(block: Node, nested: boolean, file: FileState): Descent {
  for (const statement of writtenChildren(block)) {
    if (isPlaceholder(statement) || statement.type === "ERROR") continue
    const definition = definitionOf(statement)
    switch (definition.type) {
      case "function_definition":
        addFunction(statement, definition, null, file)
        continue
      case "class_definition":
        yield addClass(statement, definition, null, file)
        continue
      case "type_alias_statement":
        addTypeAlias(statement, file)
        continue
      case "import_statement":
      case "import_from_statement":
      case "future_import_statement":
      case "global_statement":
      case "nonlocal_statement":
        continue
    }
    const names = assignedNames(statement)
    if (names !== null) {
      for (const name of names) if (name !== EXPORT_LIST) addAssignment(statement, name, file)
      for (const name of unpackedNames(statement)) {
        if (!names.includes(name)) addUnpacked(statement, name, file)
      }
      continue
    }
    if (exportListEdit(statement) !== null) continue
    for (const name of unpackedNames(statement)) addUnpacked(statement, name, file)
    if (!nested) file.moduleStatements.push(statement)
    for (const inner of blocksOf(statement)) yield visitModuleBlock(inner, true, file)
  }
}

function* visitClassBlock(block: Node, owner: Owner, file: FileState): Descent {
  for (const statement of statementsOf(block)) {
    const definition = definitionOf(statement)
    if (definition.type === "function_definition") {
      addFunction(statement, definition, owner, file)
      continue
    }
    if (definition.type === "class_definition") {
      yield addClass(statement, definition, owner, file)
      continue
    }
    const names = assignedNames(statement)
    const value = names === null ? null : assignedValueOfStatement(statement)
    if (names !== null && value?.type === "lambda") {
      for (const name of names) addLambda(statement, value, name, owner, file)
      continue
    }
    for (const inner of blocksOf(statement)) yield visitClassBlock(inner, owner, file)
  }
}

function qualified(owner: Owner | null, name: string): string {
  return owner === null ? name : `${owner.qname}.${name}`
}

function visibilityOf(name: string, owner: Owner | null, file: FileState): Visibility {
  const dunder = name.length > 4 && name.startsWith("__") && name.endsWith("__")
  if (owner !== null) {
    if (dunder) return "public"
    if (name.startsWith("__")) return "private"
    return name.startsWith("_") ? "protected" : "public"
  }
  if (file.exportList !== null) return file.exportList.has(name) ? "public" : "internal"
  return name.startsWith("_") && !dunder ? "internal" : "public"
}

// Reading an attribute any of these makes runs the function below it and gives what it gives back.
const DESCRIPTOR_DECORATORS: ReadonlySet<string> = new Set([
  "abstractproperty",
  "cached_property",
  "classproperty",
  "declared_attr",
  "hybrid_property",
  "property",
])

function addFunction(
  statement: Node,
  definition: Node,
  owner: Owner | null,
  file: FileState,
): void {
  const nameNode = definition.childForFieldName("name")
  if (nameNode === null) return
  const name = nameNode.text
  const qname = qualified(owner, name)
  const decorators = readDecorators(statement)
  const isStatic = owner !== null && decorates(decorators, "staticmethod")
  const isClassMethod = owner !== null && decorates(decorators, "classmethod")
  const getter = owner !== null && decorators.some((d) => DESCRIPTOR_DECORATORS.has(d.name))
  const accessor =
    getter || decorators.some((d) => ["setter", "getter", "deleter"].includes(d.name))
  const overload = decorates(decorators, "overload")
  const abstract = decorates(decorators, "abstractmethod")
  const receiver = owner === null || isStatic ? null : receiverName(definition)
  const derivedBy = [
    owner === null ? PYTHON_DERIVED_BY.function : PYTHON_DERIVED_BY.method,
    ...(isStatic ? [PYTHON_DERIVED_BY.staticMethod] : []),
    ...(isClassMethod ? [PYTHON_DERIVED_BY.classMethod] : []),
    ...(accessor ? [PYTHON_DERIVED_BY.property, ACCESSOR_DERIVED_BY] : []),
    ...(overload ? [PYTHON_DERIVED_BY.overload] : []),
    ...(abstract ? [ABSTRACT_DECLARATION_DERIVED_BY] : []),
  ]
  const kind: SymbolKind =
    owner === null ? "function" : name === "__init__" ? "constructor" : "method"
  const body = definition.childForFieldName("body")
  // A coroutine, a generator, a property and a constructor give back another value than the body returns.
  const returnsBody =
    kind !== "constructor" &&
    !accessor &&
    !isAsync(definition) &&
    (body === null || !yieldsIn(body))
  const returns = returnsBody ? returnedValueOf(definition, receiver) : null
  file.sink.add(
    {
      id: makePySymbolId(file.ctx.file.path, qname),
      kind,
      extKind: null,
      name: qname,
      visibility: visibilityOf(name, owner, file),
      decorators,
      signature: buildSignature(definition, owner !== null && !isStatic),
      source: sourceRange(statement, file.ctx),
      derivedBy,
      bodyNode: body,
      fullNode: definition,
      ...(returns === null ? {} : { returns }),
    },
    getter ? "getter" : overload ? "overload" : null,
  )
}

function decorates(decorators: readonly Decorator[], name: string): boolean {
  return decorators.some((decorator) => decorator.name === name)
}

function receiverName(definition: Node): string | null {
  const receiver = receiverParameter(definition)
  return receiver === null ? null : parameterName(receiver)
}

interface BaseKind {
  readonly kind: SymbolKind
  readonly derivedBy: string
}

const PROTOCOL: BaseKind = { kind: "interface", derivedBy: PYTHON_DERIVED_BY.protocol }
const TYPED_DICT: BaseKind = { kind: "interface", derivedBy: PYTHON_DERIVED_BY.typedDict }
const ENUM: BaseKind = { kind: "enum", derivedBy: PYTHON_DERIVED_BY.enum }

// What a class's bases say it is, read through the import that binds each.
const KIND_OF_BASE: ReadonlyMap<string, BaseKind> = new Map<string, BaseKind>([
  ...["typing", "typing_extensions"].flatMap((module): [string, BaseKind][] => [
    [`${module}.Protocol`, PROTOCOL],
    [`${module}.TypedDict`, TYPED_DICT],
  ]),
  ...["Enum", "IntEnum", "StrEnum", "Flag", "IntFlag", "ReprEnum"].map(
    (name): [string, BaseKind] => [`enum.${name}`, ENUM],
  ),
])

function classKindOf(definition: Node): { kind: SymbolKind; derivedBy: string | null } {
  const scopes = scopesOf(definition.tree)
  for (const base of writtenBaseNames(definition)) {
    const [head, ...rest] = base.split(".")
    if (head === undefined) continue
    const found = lookupName(scopes, definition, head)
    const imported = found.where === "unbound" ? null : importOf(found.bindings)
    if (imported === null) continue
    const path = imported.name === "*" ? rest : [imported.name, ...rest]
    const kind = KIND_OF_BASE.get([imported.module, ...path].join("."))
    if (kind !== undefined) return kind
  }
  return { kind: "class", derivedBy: null }
}

function* addClass(
  statement: Node,
  definition: Node,
  owner: Owner | null,
  file: FileState,
): Descent {
  const nameNode = definition.childForFieldName("name")
  if (nameNode === null) return
  const name = nameNode.text
  const qname = qualified(owner, name)
  const { kind, derivedBy } = classKindOf(definition)
  const info = classInfoOf(definition)
  const scopes = scopesOf(definition.tree)
  const bases = [
    ...new Set(info.bases.flatMap((base) => boundAsAtModule(scopes, definition, base) ?? [])),
  ]
  const [first] = info.bases
  const superclass = kind === "class" ? boundAsAtModule(scopes, definition, first ?? null) : null
  const fields =
    kind === "class"
      ? info.fields.map(({ name: field, declaration }) => ({
          name: field,
          text: canonicalText(declaration),
        }))
      : []
  file.sink.add(
    {
      id: makePySymbolId(file.ctx.file.path, qname),
      kind,
      extKind: null,
      name: qname,
      visibility: visibilityOf(name, owner, file),
      decorators: readDecorators(statement),
      signature: null,
      source: sourceRange(statement, file.ctx),
      derivedBy: [PYTHON_DERIVED_BY.class, ...(derivedBy === null ? [] : [derivedBy])],
      bodyNode: definition.childForFieldName("body"),
      fullNode: definition,
      ...(superclass === null
        ? {}
        : { superclass, instanceMembers: [...info.members].sort(compareCodeUnit) }),
      ...(kind === "enum" || bases.length === 0 ? {} : { interfaces: bases }),
      ...(fields.length === 0 ? {} : { fields }),
    },
    null,
  )
  const body = definition.childForFieldName("body")
  if (body !== null) yield visitClassBlock(body, { qname }, file)
}

function addLambda(
  statement: Node,
  lambda: Node,
  name: string,
  owner: Owner | null,
  file: FileState,
): void {
  const qname = qualified(owner, name)
  file.sink.add(
    {
      id: makePySymbolId(file.ctx.file.path, qname),
      kind: owner === null ? "function" : "method",
      extKind: null,
      name: qname,
      visibility: visibilityOf(name, owner, file),
      decorators: [],
      signature: buildSignature(lambda, owner !== null),
      source: sourceRange(statement, file.ctx),
      derivedBy: [PYTHON_DERIVED_BY.lambda],
      bodyNode: lambda.childForFieldName("body"),
      fullNode: lambda,
    },
    null,
  )
}

function addAssignment(statement: Node, name: string, file: FileState): void {
  const value = assignedValueOfStatement(statement)
  if (value?.type === "lambda") {
    addLambda(statement, value, name, null, file)
    return
  }
  const annotation = assignmentOf(statement)?.childForFieldName("type") ?? null
  const form = annotation === null ? null : annotationForm(annotation)
  if (form === "TypeAlias") {
    addTypeAlias(statement, file, name)
    return
  }
  const scopes = scopesOf(statement.tree)
  const annotated = annotation === null ? null : namedTypeOf(annotation)
  const constructed = value === null ? null : constructedClassOf(value)
  const valueType = boundAsAtModule(scopes, statement, annotated ?? constructed)
  const heldCall =
    annotated === null && constructed === null && value?.type === "call" ? callSiteOf(value) : null
  const reference = value === null ? null : referenceOf(value)
  file.sink.add(
    {
      id: makePySymbolId(file.ctx.file.path, name),
      kind: form === "Final" ? "const" : "variable",
      extKind: null,
      name,
      visibility: visibilityOf(name, null, file),
      decorators: [],
      signature: null,
      source: sourceRange(statement, file.ctx),
      derivedBy: [
        annotation === null ? PYTHON_DERIVED_BY.assignment : PYTHON_DERIVED_BY.annotatedAssignment,
      ],
      bodyNode: value !== null && !holdsValue(value) ? value : null,
      fullNode: statement,
      ...(valueType === null ? {} : { valueType }),
      ...(heldCall === null ? {} : { valueCall: heldCall }),
      ...(reference === null ? {} : { returns: { reference } }),
    },
    null,
  )
}

// The typing form an annotation is written with as a whole: `Final` and `Final[int]`, `TypeAlias`.
function annotationForm(annotation: Node): string | null {
  const [written] = annotation.type === "type" ? writtenChildren(annotation) : [annotation]
  if (written === undefined) return null
  const head =
    written.type === "generic_type"
      ? writtenChildren(written)[0]
      : written.type === "subscript"
        ? written.childForFieldName("value")
        : written
  const name = head === null || head === undefined ? null : dottedName(head)
  return name === null ? null : name.slice(name.lastIndexOf(".") + 1)
}

function referenceOf(value: Node): string | null {
  const written = throughParentheses(value)
  return written.type === "identifier" || written.type === "attribute" ? dottedName(written) : null
}

function addTypeAlias(statement: Node, file: FileState, assigned?: string): void {
  const name = assigned ?? aliasNameOf(statement)
  if (name === null) return
  file.sink.add(
    {
      id: makePySymbolId(file.ctx.file.path, name),
      kind: "type",
      extKind: null,
      name,
      visibility: visibilityOf(name, null, file),
      decorators: [],
      signature: null,
      source: sourceRange(statement, file.ctx),
      derivedBy: [PYTHON_DERIVED_BY.typeAlias],
      bodyNode: null,
      fullNode: statement,
    },
    null,
  )
}

function aliasNameOf(statement: Node): string | null {
  const left = statement.childForFieldName("left")
  const [written] = left === null ? [] : writtenChildren(left)
  if (written === undefined) return null
  if (written.type === "identifier") return written.text
  return written.type === "generic_type" ? (writtenChildren(written)[0]?.text ?? null) : null
}

// `a, b = f()` binds each name to a part of the value; the call is the module's own code.
// The names the targets of an assignment's chain unpack its value into: `a, (b, *c) = …`.
function unpackedNames(statement: Node): string[] {
  const assignment = assignmentOf(statement)
  if (assignment === null) return []
  const names = assignmentTargets(assignment)
    .filter((target) => UNPACKING_TARGETS.has(target.type))
    .flatMap((target) => targetsWithin(target, UNPACKING_TARGETS))
    .filter((target) => target.type === "identifier")
    .map((target) => target.text)
  return [...new Set(names)]
}

const UNPACKING_TARGETS: ReadonlySet<string> = new Set([
  "pattern_list",
  "tuple_pattern",
  "list_pattern",
  "list_splat_pattern",
])

function addUnpacked(statement: Node, name: string, file: FileState): void {
  file.sink.add(
    {
      id: makePySymbolId(file.ctx.file.path, name),
      kind: "variable",
      extKind: null,
      name,
      visibility: visibilityOf(name, null, file),
      decorators: [],
      signature: null,
      source: sourceRange(statement, file.ctx),
      derivedBy: [PYTHON_DERIVED_BY.unpackedAssignment],
      bodyNode: null,
      fullNode: statement,
    },
    null,
  )
}

function moduleScopeCandidate(
  statements: readonly Node[],
  ctx: ExtractionContext,
): SymbolCandidate<Node> | null {
  const [first, ...rest] = statements
  const last = rest.at(-1) ?? first
  if (first === undefined || last === undefined) return null
  return {
    id: makePySymbolId(ctx.file.path, MODULE_SCOPE_QNAME),
    kind: "module",
    extKind: null,
    name: MODULE_SCOPE_QNAME,
    visibility: "internal",
    decorators: [],
    signature: null,
    source: sourceRange(first, ctx, last),
    derivedBy: [PYTHON_DERIVED_BY.moduleScope],
    bodyNode: first,
    fullNode: first,
    ...(rest.length > 0
      ? {
          mergedDeclarations: rest.map((statement) => ({
            bodyNode: statement,
            fullNode: statement,
          })),
        }
      : {}),
  }
}

/** A property's getter leads its setter; an `@overload` stub leads nothing it is written beside. */
type LeadRole = "getter" | "overload" | null

interface Declared {
  readonly candidate: SymbolCandidate<Node>
  readonly role: LeadRole
}

/**
 * The declarations of one name, folded into one Symbol. The definition Python binds the name to
 * last leads the others, as a call reaches it, but where a property's getter is written, it does.
 */
class DeclarationSink {
  readonly #byId = new Map<string, Declared[]>()

  add(candidate: SymbolCandidate<Node>, role: LeadRole): void {
    const group = this.#byId.get(candidate.id)
    if (group === undefined) this.#byId.set(candidate.id, [{ candidate, role }])
    else group.push({ candidate, role })
  }

  list(): SymbolCandidate<Node>[] {
    return [...this.#byId.values()].map(fold).sort(compareBy((candidate) => candidate.id))
  }
}

function fold(group: readonly Declared[]): SymbolCandidate<Node> {
  const [only, ...more] = group
  if (only === undefined) throw new Error("a declaration group holds a declaration")
  if (more.length === 0) return only.candidate
  const lead =
    group.find((declared) => declared.role === "getter") ??
    group.findLast((declared) => declared.role !== "overload") ??
    group[group.length - 1] ??
    only
  const decorators: Decorator[] = []
  const derivedBy: string[] = []
  const merged: MergedDeclaration<Node>[] = []
  for (const { candidate } of group) {
    decorators.push(...candidate.decorators)
    for (const token of candidate.derivedBy) if (!derivedBy.includes(token)) derivedBy.push(token)
    if (candidate === lead.candidate) continue
    merged.push({ bodyNode: candidate.bodyNode, fullNode: candidate.fullNode })
    merged.push(...(candidate.mergedDeclarations ?? []))
  }
  derivedBy.push(PYTHON_DERIVED_BY.merged)
  const interfaces = [...new Set(group.flatMap(({ candidate }) => candidate.interfaces ?? []))]
  const overloads = group.flatMap(({ candidate, role }) =>
    role === "overload" && candidate !== lead.candidate && candidate.signature !== null
      ? [candidate.signature]
      : [],
  )
  const signature = lead.candidate.signature
  return {
    ...lead.candidate,
    signature:
      signature === null || overloads.length === 0 ? signature : { ...signature, overloads },
    decorators,
    derivedBy,
    mergedDeclarations: [...merged, ...(lead.candidate.mergedDeclarations ?? [])],
    ...(interfaces.length === 0 ? {} : { interfaces }),
  }
}
