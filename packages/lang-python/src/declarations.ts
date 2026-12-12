import type { Node } from "web-tree-sitter"
import { definitionOf, throughParentheses, walkDescendants, writtenChildren } from "./ast"
import { assignedValue } from "./scopes"

/** The names an assignment statement binds to its value as a whole: `x = …`, `x = y = …`, `x: T`. */
export function assignedNames(statement: Node): string[] | null {
  if (statement.type !== "expression_statement") return null
  const [assignment, ...more] = writtenChildren(statement)
  if (more.length > 0 || assignment?.type !== "assignment") return null
  const names: string[] = []
  for (
    let at: Node | null = assignment;
    at?.type === "assignment";
    at = at.childForFieldName("right")
  ) {
    const left = at.childForFieldName("left")
    if (left === null) return null
    const target = throughParentheses(left)
    if (target.type !== "identifier") return null
    names.push(target.text)
  }
  return names
}

/** The assignment a statement is, where it is one. */
export function assignmentOf(statement: Node): Node | null {
  const [assignment] = statement.type === "expression_statement" ? writtenChildren(statement) : []
  return assignment?.type === "assignment" ? assignment : null
}

/** The value a statement of `assignedNames` assigns, or null for an annotation alone. */
export function assignedValueOfStatement(statement: Node): Node | null {
  const right = assignmentOf(statement)?.childForFieldName("right")
  return right === null || right === undefined ? null : assignedValue(right)
}

const MODULE_DECLARATION_TYPES: ReadonlySet<string> = new Set([
  "function_definition",
  "class_definition",
  "decorated_definition",
  "import_statement",
  "import_from_statement",
  "future_import_statement",
  "type_alias_statement",
])

// `__all__` lists what the module exports, which visibility reads, and runs nothing else.
const EXPORT_LIST = "__all__"

/**
 * A module-level statement that declares Symbols, or only names what the module exports, rather
 * than running code of the module's own: the module scope's walk passes over it.
 */
export function isModuleDeclaration(statement: Node): boolean {
  if (MODULE_DECLARATION_TYPES.has(statement.type)) return true
  if (assignedNames(statement) !== null) return true
  const [only] = statement.type === "expression_statement" ? writtenChildren(statement) : []
  return (
    only?.type === "augmented_assignment" && only.childForFieldName("left")?.text === EXPORT_LIST
  )
}

/** A statement of a class body that declares a member Symbol: a method, a nested class, a lambda. */
export function isMemberDeclaration(statement: Node): boolean {
  const definition = definitionOf(statement)
  if (definition.type === "function_definition" || definition.type === "class_definition") {
    return true
  }
  const names = assignedNames(statement)
  const value = names === null ? null : assignedValueOfStatement(statement)
  return value?.type === "lambda"
}

/** The blocks a compound statement runs, whose statements are written at its own level. */
export function blocksOf(statement: Node): Node[] {
  switch (statement.type) {
    case "if_statement":
    case "elif_clause":
    case "else_clause":
    case "try_statement":
    case "except_clause":
    case "except_group_clause":
    case "finally_clause":
    case "for_statement":
    case "while_statement":
    case "with_statement":
    case "match_statement":
    case "case_clause":
      return writtenChildren(statement).flatMap((child) =>
        child.type === "block" ? [child] : blocksOf(child),
      )
    default:
      return []
  }
}

// A value a call, a function or an await computes is what the walk reads as calls, not as a value.
const NOT_A_VALUE_TYPES: ReadonlySet<string> = new Set(["call", "lambda", "await", "yield"])

/** Whether a value is data alone, which a rule reads, rather than code the walk reads. */
export function holdsValue(value: Node): boolean {
  if (NOT_A_VALUE_TYPES.has(value.type)) return false
  for (const node of walkDescendants(value)) if (NOT_A_VALUE_TYPES.has(node.type)) return false
  return true
}

export { EXPORT_LIST }
