import { type PositionalType, parentOf, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { canonicalPlacedText, canonicalReadings, type Respelled } from "./canonical-text"
import { collectPatternBindings } from "./pattern-bindings"
import { stringValueOf } from "./spelling"

/** The names in scope where a type is written, each with the position it is read by. */
export type Positions = ReadonlyMap<string, string>

/**
 * A type as written, and as it reads with the name of each parameter it declares, or reads of the
 * `parameters` its signature declares, written as its position. TypeScript compares no such name, so
 * `(x: string) => void` and `(item: string) => void` are one type. A position is `#depth.index`,
 * which no identifier spells: depth 0 is the signature's own list, 1 a list in the type and 2 a
 * list inside that one. A name a pattern binds adds what it takes there, as in `{ key: name }`.
 */
export function positionalType(node: Node, parameters: Positions): PositionalType {
  const names = namesByPosition(node, parameters)
  if (names.length === 0) {
    const type = canonicalPlacedText(node)
    return { type, positional: type }
  }
  const { written, respelled } = canonicalReadings(node, names)
  return { type: written, positional: respelled }
}

/** The names a signature's own parameter list binds, each with its position in the list. */
export function ownParameterPositions(list: Node | null): Positions {
  return new Map(namedIn(list, OWN_DEPTH).flatMap(boundAt))
}

const OWN_DEPTH = 0

/** The names a list in a type gives, seen as far as the type that holds the list ends. */
interface Scope {
  readonly depth: number
  readonly names: Positions
  readonly around: Scope | null
  readonly endIndex: number
  /** Where the type declares its own type parameters, whose constraints read the names around it. */
  readonly typeParameters: Node | null
}

/** Each name of a parameter in `type`, where it is read too, to be written as its position. */
function namesByPosition(type: Node, parameters: Positions): Respelled[] {
  const found: Respelled[] = []
  const own: Scope = {
    depth: OWN_DEPTH,
    names: parameters,
    around: null,
    endIndex: type.endIndex,
    typeParameters: null,
  }
  const open = [own]
  for (const node of type.descendantsOfType(NAMING_TYPES)) {
    while ((open.at(-1) ?? own).endIndex <= node.startIndex) open.pop()
    const scope = scopeSeenBy(node, open.at(-1) ?? own)
    const value = valueReadBy(node)
    const read = value === null ? undefined : positionOf(value.text, scope)
    if (value !== null && read !== undefined) found.push({ name: value, text: read })
    const depth = (scope?.depth ?? OWN_DEPTH) + 1
    const named = namedIn(listOf(node), depth)
    if (named.length === 0) continue
    for (const { name, position } of named) found.push({ name, text: position })
    open.push({
      depth,
      // A tuple's labels name nothing a `typeof` reads.
      names: new Map(node.type === "tuple_type" ? [] : named.flatMap(boundAt)),
      around: scope,
      endIndex: node.endIndex,
      typeParameters: node.childForFieldName("type_parameters"),
    })
  }
  return found
}

function scopeSeenBy(node: Node, innermost: Scope): Scope | null {
  const { typeParameters } = innermost
  const inTypeParameters =
    typeParameters !== null &&
    typeParameters.startIndex <= node.startIndex &&
    node.endIndex <= typeParameters.endIndex
  return inTypeParameters ? innermost.around : innermost
}

function positionOf(name: string, innermost: Scope | null): string | undefined {
  for (let scope = innermost; scope !== null; scope = scope.around) {
    const position = scope.names.get(name)
    if (position !== undefined) return position
  }
  return undefined
}

function boundAt({ name, position }: NamedPosition): (readonly [string, string])[] {
  if (name.type === "identifier") return [[name.text, position]]
  return collectPatternBindings(name, "skip").map((bound) => [
    bound.text,
    `${position}${takenBy(bound, name)}`,
  ])
}

/** What the name `bound` in `pattern` takes of the value: `.a.b` in `{ a: { b: name } }`. */
function takenBy(bound: Node, pattern: Node): string {
  let taken = bound.type === "shorthand_property_identifier_pattern" ? `.${bound.text}` : ""
  for (let part = bound; part.id !== pattern.id; ) {
    const around = parentOf(part)
    if (around === null) break
    if (part.type === "rest_pattern") taken = `...${taken}`
    if (around.type === "array_pattern") taken = `[${indexIn(around, part)}]${taken}`
    if (around.type === "pair_pattern") taken = `.${keyText(around)}${taken}`
    part = around
  }
  return taken
}

function indexIn(array: Node, element: Node): number {
  const before = array.children.filter((child) => child.endIndex <= element.startIndex)
  return before.filter((child) => child.type === ",").length
}

function keyText(pair: Node): string {
  const key = pair.childForFieldName("key")
  return key === null ? "" : (stringValueOf(key) ?? key.text)
}

/** What holds the names a type gives its parameters, its elements or its keys. */
function listOf(node: Node): Node | null {
  if (node.type === "tuple_type" || node.type === "index_signature") return node
  return SIGNATURE_TYPES.has(node.type) ? node.childForFieldName("parameters") : null
}

const SIGNATURE_TYPES: ReadonlySet<string> = new Set([
  "call_signature",
  "construct_signature",
  "constructor_type",
  "function_type",
  "method_signature",
])

/** The types that name a parameter, an element or a key, or read one by its name. */
const NAMING_TYPES: string[] = [
  ...SIGNATURE_TYPES,
  "asserts",
  "index_signature",
  "tuple_type",
  "type_predicate",
  "type_query",
]

interface NamedPosition {
  readonly name: Node
  readonly position: string
}

// `this` is no name: it says what the function is called on.
function namedIn(list: Node | null, depth: number): NamedPosition[] {
  if (list === null) return []
  if (list.type === "index_signature") {
    const key = list.childForFieldName("name")
    return key === null ? [] : [{ name: key, position: `#${depth}.0` }]
  }
  return writtenChildren(list).flatMap((entry, index) => {
    if (entry.type !== "required_parameter" && entry.type !== "optional_parameter") return []
    const written = entry.childForFieldName("pattern") ?? entry.childForFieldName("name")
    const name = written?.type === "rest_pattern" ? written.namedChild(0) : written
    return name === null || name === undefined || name.type === "this"
      ? []
      : [{ name, position: `#${depth}.${index}` }]
  })
}

/** The name of the value a type reads: `x` in `typeof x.y`, in `x is T` and in `asserts x`. */
function valueReadBy(type: Node): Node | null {
  if (type.type === "type_predicate") return identifierIn(type.childForFieldName("name"))
  if (type.type !== "type_query" && type.type !== "asserts") return null
  let read = writtenChildren(type)[0] ?? null
  while (read !== null) {
    const link = VALUE_CHAINS.get(read.type)
    if (link === undefined) break
    read = read.childForFieldName(link)
  }
  return identifierIn(read)
}

function identifierIn(node: Node | null): Node | null {
  return node?.type === "identifier" ? node : null
}

const VALUE_CHAINS: ReadonlyMap<string, string> = new Map([
  ["member_expression", "object"],
  ["subscript_expression", "object"],
  ["instantiation_expression", "function"],
])
