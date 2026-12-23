import { throughParentheses, walkDescendants, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { dottedName } from "./ast"
import { isCode } from "./declarations"

const COLLECTIONS: ReadonlySet<string> = new Set([
  "MappingProxyType",
  "OrderedDict",
  "deque",
  "dict",
  "frozenset",
  "list",
  "set",
  "tuple",
])

const DISPLAYS: ReadonlySet<string> = new Set(["dictionary", "list", "set", "tuple"])

/** The data a value is made of: the entries of a collection built from a literal, or the value. */
export function dataOf(value: Node): Node[] {
  return (heldEntriesOf(throughParentheses(value)) ?? [value]).filter(holdsData)
}

// A call that only holds the literal it is handed is walked as a call, and what it holds is data.
function holdsData(value: Node): boolean {
  for (const node of [value, ...walkDescendants(value)]) {
    if (isCode(node) && heldEntriesOf(node) === null) return false
  }
  return true
}

/** The entries `frozenset([…])` and its like are built from, or `dict(a=1)`'s keywords. */
function heldEntriesOf(call: Node): Node[] | null {
  if (call.type !== "call") return null
  const callee = call.childForFieldName("function")
  const name = callee === null ? null : dottedName(callee)
  if (name === null || !COLLECTIONS.has(name.slice(name.lastIndexOf(".") + 1))) return null
  const list = call.childForFieldName("arguments")
  if (list?.type !== "argument_list") return null
  const written = writtenChildren(list)
  const [only, ...more] = written
  if (only === undefined) return null
  if (written.every((argument) => argument.type === "keyword_argument")) return written
  if (more.length > 0) return null
  const literal = throughParentheses(only)
  if (DISPLAYS.has(literal.type)) return writtenChildren(literal)
  return literal.type === "string" ? [literal] : heldEntriesOf(literal)
}
