import { throughParentheses, walkDescendants, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { statementsOf, tailOf } from "./ast"
import { runsCode } from "./extract-symbols"
import { pathSegments } from "./types"

const COLLECTIONS: ReadonlySet<string> = new Set([
  "BTreeMap",
  "BTreeSet",
  "BinaryHeap",
  "HashMap",
  "HashSet",
  "IndexMap",
  "IndexSet",
  "LinkedList",
  "Vec",
  "VecDeque",
])

const LAZY_CELLS: ReadonlySet<string> = new Set(["Lazy", "LazyCell", "LazyLock"])

/** The data a value is made of: the entries of a collection built from an array, or the value. */
export function dataOf(value: Node): Node[] {
  return (heldEntriesOf(value) ?? [value]).filter(holdsData)
}

function holdsData(value: Node): boolean {
  for (const node of [value, ...walkDescendants(value)]) if (runsCode(node)) return false
  return true
}

/** The entries `HashSet::from([…])` and its like are built from, in a `LazyLock` or out of one. */
function heldEntriesOf(value: Node): Node[] | null {
  const written = throughParentheses(value)
  const call = lazilyBuilt(written) ?? written
  if (!isBuiltBy(call, COLLECTIONS, "from")) return null
  const held = soleArgumentOf(call)
  return held?.type === "array_expression" ? writtenChildren(held) : null
}

/** What the closure `LazyLock::new(|| …)` is handed builds, where building it is all it does. */
function lazilyBuilt(call: Node): Node | null {
  if (!isBuiltBy(call, LAZY_CELLS, "new")) return null
  const closure = soleArgumentOf(call)
  const body = closure?.type === "closure_expression" ? closure.childForFieldName("body") : null
  if (body?.type !== "block") return body
  return statementsOf(body).length === 1 ? tailOf(body) : null
}

function isBuiltBy(call: Node, types: ReadonlySet<string>, associated: string): boolean {
  if (call.type !== "call_expression") return false
  const [type, name] = pathSegments(call.childForFieldName("function"))?.slice(-2) ?? []
  return type !== undefined && types.has(type) && name === associated
}

function soleArgumentOf(call: Node): Node | null {
  const list = call.childForFieldName("arguments")
  const [only, ...more] = list === null ? [] : writtenChildren(list)
  return only === undefined || more.length > 0 ? null : throughParentheses(only)
}
