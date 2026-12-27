import { type Descent, descend } from "@aburi/core"
import { stringValueOf } from "@aburi/python-support"
import { throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { assignmentOf, blocksOf, EXPORT_LIST, exportListEdit } from "./declarations"

/**
 * The names the module's `__all__` lists, as the statements at its own level write them, those in
 * its `if`, `try` and other compound statements included, in the order written: assigned a list or
 * a tuple of strings, extended with `+=`, `.extend(…)` or `.append(…)`, and narrowed with
 * `.remove(…)`. Null where the module writes none, and where it writes one some other way, which
 * only running the module could read.
 */
export function readExportList(root: Node): ReadonlySet<string> | null {
  const reading: ExportListReading = { names: null, unread: false }
  descend(readStatements(writtenChildren(root), reading))
  return reading.unread ? null : reading.names
}

interface ExportListReading {
  names: Set<string> | null
  unread: boolean
}

function* readStatements(statements: readonly Node[], reading: ExportListReading): Descent {
  for (const statement of statements) {
    if (reading.unread) return
    const assignment = assignmentOf(statement)
    if (assignment !== null && assignment.childForFieldName("left")?.text === EXPORT_LIST) {
      const listed = stringsOf(assignment.childForFieldName("right"))
      if (listed === null) reading.unread = true
      else reading.names = new Set(listed)
      continue
    }
    const edit = exportListEdit(statement)
    if (edit === null) {
      yield readStatements(blocksOf(statement).flatMap(writtenChildren), reading)
      continue
    }
    const read = editOf(edit)
    if (read === null || reading.names === null) {
      reading.unread = true
      continue
    }
    for (const name of read.names) {
      if (read.removes) reading.names.delete(name)
      else reading.names.add(name)
    }
  }
}

interface ExportListEdit {
  readonly names: readonly string[]
  readonly removes: boolean
}

// Null for an edit not read here: another operator, another method, or names that are no strings.
function editOf(edit: Node): ExportListEdit | null {
  if (edit.type === "augmented_assignment") {
    if (edit.childForFieldName("operator")?.type !== "+=") return null
    const names = stringsOf(edit.childForFieldName("right"))
    return names === null ? null : { names, removes: false }
  }
  const method = edit.childForFieldName("function")?.childForFieldName("attribute")?.text
  const [first, ...more] = writtenChildren(edit.childForFieldName("arguments") ?? edit)
  if (first === undefined || more.length > 0) return null
  if (method === "extend") {
    const names = stringsOf(first)
    return names === null ? null : { names, removes: false }
  }
  if (method !== "append" && method !== "remove") return null
  const value = stringValueOf(throughParentheses(first))
  return value === null ? null : { names: [value], removes: method === "remove" }
}

// `__all__ = 'f', 'g'` assigns a tuple as `('f', 'g')` does.
function stringsOf(value: Node | null): string[] | null {
  if (value === null) return null
  const written = throughParentheses(value)
  if (!SEQUENCE_TYPES.has(written.type)) return null
  const names: string[] = []
  for (const element of writtenChildren(written)) {
    const name = stringValueOf(throughParentheses(element))
    if (name === null) return null
    names.push(name)
  }
  return names
}

const SEQUENCE_TYPES: ReadonlySet<string> = new Set(["list", "tuple", "expression_list"])
