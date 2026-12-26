import { compareBy, type Descent, descend, makeLanguageId, makeSymbolId } from "@aburi/core"
import { sourceRange, Unread, walkDescendants, writtenChildren } from "@aburi/tree-sitter-support"
import {
  ABSTRACT_DECLARATION_DERIVED_BY,
  AMBIENT_DECLARATION_DERIVED_BY,
  type ExtractionContext,
  type FieldMember,
  type LanguageId,
  MERGED_KIND_DERIVED_BY_PREFIX,
  type MergedDeclaration,
  type SymbolCandidate,
  type SymbolId,
  type SymbolKind,
  type Visibility,
} from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { attributesOf, nameIn, visibilityModifierOf } from "./ast"
import { declarationsIn, readAttributes } from "./attributes"
import { callSiteOf, heldCall, isRecordedCall } from "./calls"
import { canonicalText } from "./canonical-text"
import { adtKindOf, callableExtKind } from "./fp"
import { scopesOf } from "./scopes"
import { buildSignature, enumSignature, returnedValueOf } from "./signature"
import { isMarkedTest, opensAsTest } from "./test-code"
import {
  boundTraitNames,
  implOwnerName,
  implTraitName,
  implTraitOwnerName,
  namedTypeOf,
  typeContextOf,
} from "./types"

export const RUST_LANGUAGE_ID: LanguageId = makeLanguageId("rs")

export function makeRustSymbolId(file: string, qname: string): SymbolId {
  return makeSymbolId({ language: RUST_LANGUAGE_ID, file, qualifiedName: qname })
}

/** Every rationale this plugin writes, under the prefix its manifest declares. */
export const RUST_DERIVED_BY = {
  function: "rust:function",
  method: "rust:method",
  traitMethod: "rust:trait-method",
  traitImpl: "rust:trait-impl",
  struct: "rust:struct",
  union: "rust:union",
  enum: "rust:enum",
  trait: "rust:trait",
  alias: "rust:type-alias",
  const: "rust:const",
  static: "rust:static",
  foreign: "rust:extern-block",
  module: "rust:module",
  merged: "rust:declaration-merged",
} as const

export function extractSymbols(tree: Tree, ctx: ExtractionContext): SymbolCandidate<Node>[] {
  const sink = new DeclarationSink()
  const reading: Reading = {
    ctx,
    sink,
    traitsByType: traitsImplementedIn(tree.rootNode),
    inTests: opensAsTest(tree.rootNode),
  }
  descend(readItems(tree.rootNode, [], reading))
  return sink.list()
}

interface Reading {
  readonly ctx: ExtractionContext
  readonly sink: DeclarationSink
  /** The traits each type the file declares implements, by the type's qualified name. */
  readonly traitsByType: ReadonlyMap<string, readonly string[]>
  /** Whether what holds the items being read is test code, which makes each of them so. */
  readonly inTests: boolean
}

function within(holder: Node, reading: Reading): Reading {
  return reading.inTests || !isMarkedTest(holder) ? reading : { ...reading, inTests: true }
}

function testCodeOf(item: Node, reading: Reading): Pick<SymbolCandidate<Node>, "testCode"> {
  return reading.inTests || isMarkedTest(item) ? { testCode: true } : {}
}

function* readItems(holder: Node, modules: readonly string[], reading: Reading): Descent {
  for (const item of writtenChildren(holder)) {
    const name = nameIn(item)
    const qname = name === undefined ? null : [...modules, name].join(".")
    switch (item.type) {
      case "function_item":
        if (qname !== null)
          addCallable(
            item,
            qname,
            "function",
            visibilityOf(item),
            [RUST_DERIVED_BY.function],
            reading,
          )
        break
      case "struct_item":
      case "union_item":
        if (qname !== null) addStruct(item, qname, reading)
        break
      case "enum_item":
        if (qname !== null) addEnum(item, qname, reading)
        break
      case "trait_item":
        if (qname !== null) addTrait(item, qname, reading)
        break
      case "type_item":
        if (qname !== null) addAlias(item, qname, reading)
        break
      case "const_item":
      case "static_item":
        if (qname !== null) addValue(item, qname, reading)
        break
      case "impl_item":
        addImpl(item, modules, reading)
        break
      case "foreign_mod_item":
        addForeign(item, modules, reading)
        break
      case "mod_item": {
        const body = item.childForFieldName("body")
        if (body === null || qname === null || name === undefined) break
        const inside = opensAsTest(body) ? { ...reading, inTests: true } : within(item, reading)
        addModule(item, qname, inside)
        yield readItems(body, [...modules, name], inside)
        break
      }
    }
  }
}

/**
 * `pub` is anyone's; `pub(crate)`, `pub(super)` and `pub(in path)` the crate's; none and
 * `pub(self)`, the module's own.
 */
export function visibilityOf(item: Node): Visibility {
  const modifier = visibilityModifierOf(item)
  if (modifier === null) return "private"
  const [scope] = writtenChildren(modifier)
  if (scope === undefined) return modifier.text.includes("(") ? "internal" : "public"
  return scope.type === "self" ? "private" : "internal"
}

// The item's range starts at the attributes written above it, which are part of what it declares.
function rangeOf(item: Node, ctx: ExtractionContext): SymbolCandidate<Node>["source"] {
  const [first] = attributesOf(item)
  return sourceRange(first ?? item, ctx, item)
}

function addCallable(
  definition: Node,
  qname: string,
  kind: "function" | "method",
  visibility: Visibility,
  derivedBy: string[],
  reading: Reading,
): void {
  const body = definition.childForFieldName("body")
  const returns = returnedValueOf(definition)
  reading.sink.add({
    id: makeRustSymbolId(reading.ctx.file.path, qname),
    kind,
    extKind: callableExtKind(definition, scopesOf(definition.tree)),
    name: qname,
    visibility,
    decorators: readAttributes(definition),
    signature: buildSignature(definition),
    source: rangeOf(definition, reading.ctx),
    derivedBy,
    bodyNode: body,
    fullNode: definition,
    ...(returns === null ? {} : { returns }),
    ...testCodeOf(definition, reading),
  })
}

function addStruct(item: Node, qname: string, reading: Reading): void {
  const body = item.childForFieldName("body")
  const fields = fieldsOf(body)
  const interfaces = reading.traitsByType.get(qname) ?? []
  reading.sink.add({
    ...typeBase(item, qname, reading),
    kind: "class",
    extKind: null,
    derivedBy: [item.type === "union_item" ? RUST_DERIVED_BY.union : RUST_DERIVED_BY.struct],
    ...(interfaces.length === 0 ? {} : { interfaces: [...interfaces] }),
    ...(fields.length === 0 ? {} : { fields }),
  })
}

/**
 * A struct's fields by name, a tuple struct's by position: `0`, `1`. Each is what declares it, from
 * the attributes above it: `#[serde(rename = "ID")] pub id: u32`.
 */
export function fieldsOf(body: Node | null): FieldMember[] {
  if (body === null) return []
  const fields: FieldMember[] = []
  const isTuple = body.type === "ordered_field_declaration_list"
  let modifiers: string[] = []
  for (const { node, attributes } of declarationsIn(body)) {
    const written = [...modifiers, ...attributes, canonicalText(node)]
    // The grammar writes a tuple field's visibility beside its type, not around it.
    modifiers = node.type === "visibility_modifier" ? written : []
    if (modifiers.length > 0) continue
    const name = isTuple ? String(fields.length) : nameIn(node)
    if (name !== undefined) fields.push({ name, text: written.join(" ") })
  }
  return fields
}

function addEnum(item: Node, qname: string, reading: Reading): void {
  const interfaces = reading.traitsByType.get(qname) ?? []
  reading.sink.add({
    ...typeBase(item, qname, reading),
    kind: "enum",
    extKind: adtKindOf(item),
    signature: enumSignature(item),
    derivedBy: [RUST_DERIVED_BY.enum],
    ...(interfaces.length === 0 ? {} : { interfaces: [...interfaces] }),
  })
}

function addTrait(item: Node, qname: string, reading: Reading): void {
  const supertraits = boundTraitNames(item.childForFieldName("bounds"), typeContextOf(item))
  reading.sink.add({
    ...typeBase(item, qname, reading),
    kind: "interface",
    extKind: null,
    derivedBy: [RUST_DERIVED_BY.trait],
    ...(supertraits.length === 0 ? {} : { interfaces: supertraits }),
  })
  const visibility = visibilityOf(item)
  const inside = within(item, reading)
  for (const member of membersOf(item)) {
    const name = nameIn(member)
    if (name === undefined) continue
    const memberName = `${qname}.${name}`
    if (member.type === "function_item") {
      addCallable(member, memberName, "method", visibility, [RUST_DERIVED_BY.traitMethod], inside)
    } else if (member.type === "function_signature_item") {
      addCallable(
        member,
        memberName,
        "method",
        visibility,
        [RUST_DERIVED_BY.traitMethod, ABSTRACT_DECLARATION_DERIVED_BY],
        inside,
      )
    }
  }
}

// An inline module is a namespace its items are named under: `util.help` for `help` in `mod util`.
function addModule(item: Node, qname: string, reading: Reading): void {
  reading.sink.add({
    ...typeBase(item, qname, reading),
    kind: "namespace",
    extKind: null,
    derivedBy: [RUST_DERIVED_BY.module],
  })
}

function addAlias(item: Node, qname: string, reading: Reading): void {
  reading.sink.add({
    ...typeBase(item, qname, reading),
    kind: "type",
    extKind: null,
    derivedBy: [RUST_DERIVED_BY.alias],
  })
}

function typeBase(item: Node, qname: string, reading: Reading) {
  return {
    id: makeRustSymbolId(reading.ctx.file.path, qname),
    name: qname,
    visibility: visibilityOf(item),
    decorators: readAttributes(item),
    signature: null,
    source: rangeOf(item, reading.ctx),
    bodyNode: null,
    fullNode: item,
    ...testCodeOf(item, reading),
  }
}

function addValue(item: Node, qname: string, reading: Reading): void {
  const value = item.childForFieldName("value")
  const typeNode = item.childForFieldName("type")
  const isStatic = item.type === "static_item"
  const valueType = isStatic ? namedTypeOf(typeNode, typeContextOf(item)) : null
  const held = isStatic && valueType === null && value !== null ? heldCall(value) : null
  const valueCall = held === null ? null : callSiteOf(held)
  reading.sink.add({
    id: makeRustSymbolId(reading.ctx.file.path, qname),
    kind: isStatic ? "variable" : "const",
    extKind: null,
    name: qname,
    visibility: visibilityOf(item),
    decorators: readAttributes(item),
    signature: null,
    source: rangeOf(item, reading.ctx),
    derivedBy: [isStatic ? RUST_DERIVED_BY.static : RUST_DERIVED_BY.const],
    bodyNode: value !== null && holdsCode(value) ? value : null,
    fullNode: item,
    ...(valueType === null ? {} : { valueType }),
    ...(valueCall === null ? {} : { valueCall }),
    ...testCodeOf(item, reading),
  })
}

/** Whether a value runs code when it is evaluated: it calls, or holds a closure or a block. */
export function holdsCode(value: Node): boolean {
  if (runsCode(value)) return true
  for (const node of walkDescendants(value)) if (runsCode(node)) return true
  return false
}

export function runsCode(node: Node): boolean {
  return (
    isRecordedCall(node) ||
    node.type === "closure_expression" ||
    node.type === "block" ||
    node.type === "async_block"
  )
}

// An `impl`'s functions are its type's members, `Type.name`, whichever trait they implement; a
// blanket `impl` of a trait, for every type, names them the trait's.
function addImpl(impl: Node, modules: readonly string[], reading: Reading): void {
  const trait = implTraitName(impl, modules)
  const owner = implOwnerName(impl, modules) ?? implTraitOwnerName(impl, modules)
  if (owner === null) return
  const inside = within(impl, reading)
  for (const member of membersOf(impl)) {
    const name = nameIn(member)
    if (name === undefined) continue
    const qname = `${owner}.${name}`
    if (member.type === "function_item") {
      const derivedBy =
        trait === null
          ? [RUST_DERIVED_BY.method]
          : [RUST_DERIVED_BY.method, RUST_DERIVED_BY.traitImpl]
      // An `impl` of a trait writes no visibility: its methods are public wherever the trait is reachable.
      const visibility = trait === null ? visibilityOf(member) : "public"
      addCallable(member, qname, "method", visibility, derivedBy, inside)
    } else if (member.type === "const_item") {
      addValue(member, qname, inside)
    }
  }
}

function membersOf(owner: Node): Node[] {
  const body = owner.childForFieldName("body")
  return body === null ? [] : writtenChildren(body)
}

// An `extern` block declares functions another language defines.
function addForeign(block: Node, modules: readonly string[], reading: Reading): void {
  const inside = within(block, reading)
  for (const member of membersOf(block)) {
    if (member.type !== "function_signature_item") continue
    const name = nameIn(member)
    if (name === undefined) continue
    addCallable(
      member,
      [...modules, name].join("."),
      "function",
      visibilityOf(member),
      [RUST_DERIVED_BY.function, RUST_DERIVED_BY.foreign, AMBIENT_DECLARATION_DERIVED_BY],
      inside,
    )
  }
}

// `impl Display for User` in the file that declares `User`: what dispatch through the trait reaches.
function traitsImplementedIn(root: Node): Map<string, string[]> {
  const traits = new Map<string, string[]>()
  const itemsOf = (holder: Node, modules: readonly string[]) =>
    writtenChildren(holder).map((item) => ({ item, modules }))
  const unread = new Unread(itemsOf(root, []))
  for (const { item, modules } of unread) {
    if (item.type === "mod_item") {
      const name = nameIn(item)
      const body = item.childForFieldName("body")
      if (name !== undefined && body !== null) unread.add(itemsOf(body, [...modules, name]))
      continue
    }
    if (item.type !== "impl_item") continue
    const owner = implOwnerName(item, modules)
    const trait = implTraitName(item, modules)
    if (owner === null || trait === null) continue
    const known = traits.get(owner)
    if (known === undefined) traits.set(owner, [trait])
    else if (!known.includes(trait)) known.push(trait)
  }
  return traits
}

/**
 * The declarations of one id, folded into one Symbol: an inherent method and a trait's method of
 * one name, a value and a type or a module of one name, which Rust keeps in namespaces of their
 * own, and a name the parser recovered twice. A value leads, as what runs, and then the first
 * written. The name is seen as far as the widest seen of them.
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
  const lead = group.find((candidate) => VALUE_KINDS.has(candidate.kind)) ?? group[0]
  if (lead === undefined) throw new Error("a declaration group holds a declaration")
  if (group.length === 1) return lead
  const derivedBy = new Set(lead.derivedBy)
  const merged: MergedDeclaration<Node>[] = []
  for (const candidate of group) {
    for (const token of candidate.derivedBy) derivedBy.add(token)
    if (candidate === lead) continue
    merged.push({ bodyNode: candidate.bodyNode, fullNode: candidate.fullNode })
  }
  for (const { kind } of group) {
    if (kind !== lead.kind) derivedBy.add(`${MERGED_KIND_DERIVED_BY_PREFIX}${kind}`)
  }
  const interfaces = new Set(group.flatMap((candidate) => candidate.interfaces ?? []))
  const { testCode: _ofLead, ...led } = lead
  return {
    ...led,
    ...(group.every(({ testCode }) => testCode === true) ? { testCode: true } : {}),
    visibility: widest(group.map((candidate) => candidate.visibility)),
    decorators: group.flatMap((candidate) => candidate.decorators),
    derivedBy: [...derivedBy, RUST_DERIVED_BY.merged],
    mergedDeclarations: merged,
    ...(interfaces.size === 0 ? {} : { interfaces: [...interfaces] }),
  }
}

function widest(visibilities: readonly Visibility[]): Visibility {
  return NARROWING.find((visibility) => visibilities.includes(visibility)) ?? "private"
}

const NARROWING: readonly Visibility[] = ["public", "internal", "private"]

const VALUE_KINDS: ReadonlySet<SymbolKind> = new Set(["function", "method", "const", "variable"])
