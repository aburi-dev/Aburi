import { type PositionalType, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { canonicalPlacedText } from "./canonical-text"

/**
 * A type as written, and as it reads with the name of each parameter it declares, or reads of the
 * `parameters` its signature declares, written as its position. TypeScript compares no such name, so
 * `(x: string) => void` and `(item: string) => void` are one type. A position is `#depth.index`,
 * which no identifier spells: depth 0 is the signature's own list, 1 a list in the type and 2 a
 * list inside that one.
 */
export function positionalType(
  node: Node,
  parameters: ReadonlyMap<string, string>,
): PositionalType {
  const type = canonicalPlacedText(node)
  const positions = parameterPositions(node, parameters)
  return { type, positional: positions.size === 0 ? type : canonicalPlacedText(node, positions) }
}

/** The names a signature's own parameter list binds, each with its position in the list. */
export function ownParameterPositions(list: Node | null): ReadonlyMap<string, string> {
  return new Map(
    namedIn(list, OWN_DEPTH).map(({ name, position }) => [name.text, position] as const),
  )
}

const OWN_DEPTH = 0

interface Scope {
  readonly node: Node
  readonly depth: number
  readonly positions: ReadonlyMap<string, string>
}

/** By node id, the position each name of a parameter in `type` stands for, where it is read too. */
function parameterPositions(
  type: Node,
  parameters: ReadonlyMap<string, string>,
): ReadonlyMap<number, string> {
  const found = new Map<number, string>()
  const unread = new Unread<Scope>([{ node: type, depth: OWN_DEPTH, positions: parameters }])
  for (const { node, depth, positions } of unread) {
    const value = valueReadBy(node)
    const read = value === null ? undefined : positions.get(value.text)
    if (value !== null && read !== undefined) found.set(value.id, read)
    const named = namedIn(listOf(node), depth + 1)
    for (const { name, position } of named) found.set(name.id, position)
    const inner = named.length === 0 ? { depth, positions } : withNames(positions, named, depth + 1)
    unread.add(writtenChildren(node).map((child) => ({ node: child, ...inner })))
  }
  return found
}

function withNames(
  around: ReadonlyMap<string, string>,
  named: readonly NamedPosition[],
  depth: number,
): Pick<Scope, "depth" | "positions"> {
  const own = named.map(({ name, position }) => [name.text, position] as const)
  return { depth, positions: new Map([...around, ...own]) }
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
