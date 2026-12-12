import type { Node } from "web-tree-sitter"
import { throughParentheses, writtenChildren } from "./ast"
import { assignmentOf, EXPORT_LIST } from "./declarations"
import { stringValueOf } from "./strings"

/**
 * The names the module's `__all__` lists, as its top level writes them: assigned a list or a tuple
 * of strings, extended with `+=`, `.extend(…)` or `.append(…)`. Null where the module writes none,
 * and where it writes one some other way, which only running the module could read.
 */
export function readExportList(root: Node): ReadonlySet<string> | null {
  let names: Set<string> | null = null
  for (const statement of writtenChildren(root)) {
    const assignment = assignmentOf(statement)
    if (assignment !== null && assignment.childForFieldName("left")?.text === EXPORT_LIST) {
      const listed = stringsOf(assignment.childForFieldName("right"))
      if (listed === null) return null
      names = new Set(listed)
      continue
    }
    const added = additionOf(statement)
    if (added === undefined) continue
    if (added === null || names === null) return null
    for (const name of added) names.add(name)
  }
  return names
}

// Undefined where the statement does not touch `__all__`, null where it does in a way not read here.
function additionOf(statement: Node): readonly string[] | null | undefined {
  const [only] = statement.type === "expression_statement" ? writtenChildren(statement) : []
  if (only === undefined) return undefined
  if (only.type === "augmented_assignment") {
    if (only.childForFieldName("left")?.text !== EXPORT_LIST) return undefined
    return only.childForFieldName("operator")?.type === "+="
      ? stringsOf(only.childForFieldName("right"))
      : null
  }
  if (only.type !== "call") return undefined
  const callee = only.childForFieldName("function")
  if (callee?.type !== "attribute") return undefined
  if (callee.childForFieldName("object")?.text !== EXPORT_LIST) return undefined
  const method = callee.childForFieldName("attribute")?.text
  const [first, ...more] = writtenChildren(only.childForFieldName("arguments") ?? only)
  if (first === undefined || more.length > 0) return null
  if (method === "extend") return stringsOf(first)
  if (method !== "append") return null
  const value = stringValueOf(throughParentheses(first))
  return value === null ? null : [value]
}

function stringsOf(value: Node | null): string[] | null {
  if (value === null) return null
  const written = throughParentheses(value)
  if (written.type !== "list" && written.type !== "tuple") return null
  const names: string[] = []
  for (const element of writtenChildren(written)) {
    const name = stringValueOf(throughParentheses(element))
    if (name === null) return null
    names.push(name)
  }
  return names
}
