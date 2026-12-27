import { dottedName } from "@aburi/python-support"
import { throughParentheses, walkDescendants, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { isCode } from "./declarations"

const COLLECTIONS: ReadonlyMap<string, string> = new Map([
  ["MappingProxyType", "types"],
  ["OrderedDict", "collections"],
  ["deque", "collections"],
  ["dict", "builtins"],
  ["frozenset", "builtins"],
  ["list", "builtins"],
  ["set", "builtins"],
  ["tuple", "builtins"],
])

const BUILT_FROM_KEYWORDS: ReadonlySet<string> = new Set(["OrderedDict", "dict"])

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
  let at = call
  while (at.type === "call") {
    const collection = collectionOf(at)
    if (collection === null) return null
    const list = at.childForFieldName("arguments")
    if (list?.type !== "argument_list") return null
    const written = writtenChildren(list)
    const [only, ...more] = written
    if (only === undefined) return null
    if (written.every((argument) => argument.type === "keyword_argument")) {
      return BUILT_FROM_KEYWORDS.has(collection) ? written : null
    }
    if (more.length > 0) return null
    const literal = throughParentheses(only)
    if (DISPLAYS.has(literal.type)) return writtenChildren(literal)
    if (literal.type === "string") return [literal]
    at = literal
  }
  return null
}

// Any other receiver's `dict` or `list` is a method of its own: `settings.dict(exclude_none=True)`.
function collectionOf(call: Node): string | null {
  const callee = call.childForFieldName("function")
  const [name, ...receiver] =
    (callee === null ? null : dottedName(callee))?.split(".").reverse() ?? []
  if (name === undefined || !COLLECTIONS.has(name)) return null
  return receiver.length === 0 || receiver.join(".") === COLLECTIONS.get(name) ? name : null
}
