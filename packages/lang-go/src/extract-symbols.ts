import { compareBy, compareCodeUnit, makeLanguageId, makeSymbolId } from "@aburi/core"
import { sourceRange, throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import {
  AMBIENT_DECLARATION_DERIVED_BY,
  type ExtractionContext,
  type FieldMember,
  type LanguageId,
  type MergedDeclaration,
  type SymbolCandidate,
  type SymbolId,
  type SymbolKind,
  type Visibility,
} from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { BLANK, declaredNames, expressionsOf, specsOf } from "./ast"
import { callHeldBy, callSiteOf, constructedTypeOf } from "./calls"
import { canonicalText } from "./canonical-text"
import { declaredValueOf, holdsCode } from "./declarations"
import { buildSignature, returnedValueOf } from "./signature"
import { typeParameterNames } from "./type-parameters"
import { embeddedFieldName, namedTypeOf } from "./types"

export const GO_LANGUAGE_ID: LanguageId = makeLanguageId("go")

export function makeGoSymbolId(file: string, qname: string): SymbolId {
  return makeSymbolId({ language: GO_LANGUAGE_ID, file, qualifiedName: qname })
}

/** Every rationale this plugin writes, under the prefix its manifest declares. */
export const GO_DERIVED_BY = {
  function: "go:function-declaration",
  method: "go:method-declaration",
  type: "go:type-declaration",
  struct: "go:struct",
  interface: "go:interface",
  alias: "go:type-alias",
  const: "go:const-declaration",
  var: "go:var-declaration",
  merged: "go:declaration-merged",
} as const

export function extractSymbols(tree: Tree, ctx: ExtractionContext): SymbolCandidate<Node>[] {
  const sink = new DeclarationSink()
  for (const declaration of writtenChildren(tree.rootNode)) {
    switch (declaration.type) {
      case "function_declaration":
        addFunction(declaration, ctx, sink)
        break
      case "method_declaration":
        addMethod(declaration, ctx, sink)
        break
      case "type_declaration":
        for (const spec of writtenChildren(declaration)) addType(declaration, spec, ctx, sink)
        break
      case "const_declaration":
        for (const spec of specsOf(declaration, "const_spec")) {
          addValues(declaration, spec, "const", ctx, sink)
        }
        break
      case "var_declaration":
        for (const spec of specsOf(declaration, "var_spec")) {
          addValues(declaration, spec, "variable", ctx, sink)
        }
        break
    }
  }
  return sink.list()
}

/** A name a package exports starts with an upper-case letter; any other is the package's own. */
export function visibilityOf(name: string): Visibility {
  return /^\p{Lu}/u.test(name) ? "public" : "package"
}

// A declaration written alone is read with its keyword; one of a parenthesized group, by itself.
// A grammar wraps a `var` group's specs in a list of their own.
function rangeNode(declaration: Node, spec: Node): Node {
  const specs = writtenChildren(declaration).flatMap((child) =>
    child.type.endsWith("_spec_list") ? writtenChildren(child) : [child],
  )
  return specs.length === 1 ? declaration : spec
}

function addFunction(declaration: Node, ctx: ExtractionContext, sink: DeclarationSink): void {
  const name = declaration.childForFieldName("name")?.text
  if (name === undefined || name === BLANK) return
  addCallable(declaration, name, name, "function", GO_DERIVED_BY.function, ctx, sink)
}

function addMethod(declaration: Node, ctx: ExtractionContext, sink: DeclarationSink): void {
  const name = declaration.childForFieldName("name")?.text
  const owner = receiverTypeName(declaration.childForFieldName("receiver"))
  if (name === undefined || owner === null || name === BLANK) return
  addCallable(declaration, name, `${owner}.${name}`, "method", GO_DERIVED_BY.method, ctx, sink)
}

/** The type a method's receiver names, its pointer and type arguments aside. */
export function receiverTypeName(receiver: Node | null): string | null {
  const [parameter] = receiver === null ? [] : writtenChildren(receiver)
  let type = parameter?.childForFieldName("type") ?? null
  for (;;) {
    if (type === null) return null
    if (type.type === "type_identifier") return type.text
    if (type.type === "generic_type") type = type.childForFieldName("type")
    else if (type.type === "pointer_type" || type.type === "parenthesized_type") {
      type = writtenChildren(type).at(-1) ?? null
    } else return null
  }
}

function addCallable(
  declaration: Node,
  name: string,
  qname: string,
  kind: SymbolKind,
  derivedBy: string,
  ctx: ExtractionContext,
  sink: DeclarationSink,
): void {
  const body = declaration.childForFieldName("body")
  const returns = returnedValueOf(declaration)
  sink.add({
    id: makeGoSymbolId(ctx.file.path, qname),
    kind,
    extKind: null,
    name: qname,
    visibility: visibilityOf(name),
    decorators: [],
    signature: buildSignature(declaration),
    source: sourceRange(declaration, ctx),
    // A function written without a body is implemented outside Go, in assembly or through linkname.
    derivedBy: body === null ? [derivedBy, AMBIENT_DECLARATION_DERIVED_BY] : [derivedBy],
    bodyNode: body,
    fullNode: declaration,
    ...(returns === null ? {} : { returns }),
  })
}

function addType(
  declaration: Node,
  spec: Node,
  ctx: ExtractionContext,
  sink: DeclarationSink,
): void {
  const name = spec.childForFieldName("name")?.text
  if (name === undefined || name === BLANK) return
  const type = spec.childForFieldName("type")
  const base = {
    id: makeGoSymbolId(ctx.file.path, name),
    extKind: null,
    name,
    visibility: visibilityOf(name),
    decorators: [],
    signature: null,
    source: sourceRange(rangeNode(declaration, spec), ctx),
    bodyNode: null,
    fullNode: spec,
  }
  if (spec.type === "type_alias") {
    sink.add({ ...base, kind: "type", derivedBy: [GO_DERIVED_BY.alias] })
    return
  }
  const typeParameters = new Set(typeParameterNames(spec.childForFieldName("type_parameters")))
  if (type?.type === "interface_type") {
    const embedded = embeddedInterfaces(type, typeParameters)
    sink.add({
      ...base,
      kind: "interface",
      derivedBy: [GO_DERIVED_BY.type, GO_DERIVED_BY.interface],
      ...(embedded.length === 0 ? {} : { interfaces: embedded }),
    })
    return
  }
  if (type?.type !== "struct_type") {
    sink.add({ ...base, kind: "class", derivedBy: [GO_DERIVED_BY.type] })
    return
  }
  const fields = structFields(type, typeParameters)
  const [first] = fields.filter((field) => field.embedded !== null)
  sink.add({
    ...base,
    kind: "class",
    derivedBy: [GO_DERIVED_BY.type, GO_DERIVED_BY.struct],
    ...(first?.embedded == null
      ? {}
      : {
          superclass: first.embedded,
          instanceMembers: [...new Set(fields.map((field) => field.name))].sort(compareCodeUnit),
        }),
    ...(fields.length === 0
      ? {}
      : { fields: fields.map(({ name: field, text }): FieldMember => ({ name: field, text })) }),
  })
}

interface StructField {
  readonly name: string
  readonly text: string
  /** For an embedded field, the type whose members the struct promotes. */
  readonly embedded: string | null
}

/** A struct's fields by name, an embedded one by its type's: `*Base` and `pkg.Base` are `Base`. */
export function structFields(struct: Node, typeParameters: ReadonlySet<string>): StructField[] {
  const list = writtenChildren(struct).find((child) => child.type === "field_declaration_list")
  return (list === undefined ? [] : writtenChildren(list)).flatMap((declaration): StructField[] => {
    if (declaration.type !== "field_declaration") return []
    const text = canonicalText(declaration)
    const names = declaredNames(declaration)
    if (names.length > 0) {
      return names.map((name) => ({ name: name.text, text, embedded: null }))
    }
    const written = declaration.childForFieldName("type")
    const name = embeddedFieldName(written, typeParameters)
    return name === null ? [] : [{ name, text, embedded: namedTypeOf(written, typeParameters) }]
  })
}

// The interfaces an interface embeds, each a type written alone; a union or a `~T` constrains.
function embeddedInterfaces(type: Node, typeParameters: ReadonlySet<string>): string[] {
  const names = writtenChildren(type).flatMap((element) => {
    if (element.type !== "type_elem") return []
    const [only, ...more] = writtenChildren(element)
    const name = more.length === 0 && only !== undefined ? namedTypeOf(only, typeParameters) : null
    return name === null ? [] : [name]
  })
  return [...new Set(names)]
}

function addValues(
  declaration: Node,
  spec: Node,
  kind: "const" | "variable",
  ctx: ExtractionContext,
  sink: DeclarationSink,
): void {
  const names = declaredNames(spec)
  const values = expressionsOf(spec.childForFieldName("value"))
  // `var a, b = f()` runs `f` once, for the first of the names it assigns.
  const [shared] = values.length === 1 && names.length > 1 ? values : []
  const firstNamed = names.find((name) => name.text !== BLANK)
  for (const nameNode of names) {
    const name = nameNode.text
    if (name === BLANK) continue
    const value =
      shared === undefined
        ? (declaredValueOf(spec, name)?.value ?? null)
        : nameNode.id === firstNamed?.id
          ? shared
          : null
    const typeNode = spec.childForFieldName("type")
    const written = value === null ? null : throughParentheses(value)
    const valueType =
      kind === "variable"
        ? (namedTypeOf(typeNode) ?? (written === null ? null : constructedTypeOf(written, NONE)))
        : null
    const heldCall =
      kind === "variable" && valueType === null && written !== null ? callHeldBy(written) : null
    const valueCall = heldCall === null ? null : callSiteOf(heldCall)
    const reference = written === null ? null : referenceOf(written)
    sink.add({
      id: makeGoSymbolId(ctx.file.path, name),
      kind,
      extKind: null,
      name,
      visibility: visibilityOf(name),
      decorators: [],
      signature: null,
      source: sourceRange(rangeNode(declaration, spec), ctx),
      derivedBy: [kind === "const" ? GO_DERIVED_BY.const : GO_DERIVED_BY.var],
      bodyNode: value !== null && holdsCode(value) ? value : null,
      fullNode: spec,
      ...(valueType === null ? {} : { valueType }),
      ...(valueCall === null ? {} : { valueCall }),
      ...(reference === null ? {} : { returns: { reference } }),
    })
  }
}

const NONE: ReadonlySet<string> = new Set()

// `var handle = serve` names a function, whose calls a call through the variable reaches.
function referenceOf(value: Node): string | null {
  const fields: string[] = []
  let at = value
  while (at.type === "selector_expression") {
    const operand = at.childForFieldName("operand")
    const field = at.childForFieldName("field")
    if (operand === null || field === null) return null
    fields.push(field.text)
    at = throughParentheses(operand)
  }
  return at.type === "identifier" ? [at.text, ...fields.reverse()].join(".") : null
}

/**
 * The declarations of one id, folded into one Symbol: a package's `init` functions, which Go
 * runs one after another, and a name the parser recovered twice. The first written leads.
 */
class DeclarationSink {
  readonly #byId = new Map<string, SymbolCandidate<Node>[]>()

  add(candidate: SymbolCandidate<Node>): void {
    const group = this.#byId.get(candidate.id)
    if (group === undefined) this.#byId.set(candidate.id, [candidate])
    else group.push(candidate)
  }

  list(): SymbolCandidate<Node>[] {
    return [...this.#byId.values()].map(fold).sort(compareBy((candidate) => candidate.id))
  }
}

function fold(group: readonly SymbolCandidate<Node>[]): SymbolCandidate<Node> {
  const [lead, ...more] = group
  if (lead === undefined) throw new Error("a declaration group holds a declaration")
  if (more.length === 0) return lead
  const derivedBy = [...lead.derivedBy]
  const merged: MergedDeclaration<Node>[] = []
  for (const candidate of more) {
    for (const token of candidate.derivedBy) if (!derivedBy.includes(token)) derivedBy.push(token)
    merged.push({ bodyNode: candidate.bodyNode, fullNode: candidate.fullNode })
  }
  derivedBy.push(GO_DERIVED_BY.merged)
  return { ...lead, derivedBy, mergedDeclarations: merged }
}
