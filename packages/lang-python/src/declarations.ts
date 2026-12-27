import { definitionOf } from "@aburi/python-support"
import { throughParentheses, walkDescendants, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { assignedValue } from "./scopes"

/**
 * The names an assignment statement binds to its value as a whole: `x = …`, `x = y = …`, `x: T`,
 * and the plain names of a chain whose other targets unpack the value or store it elsewhere,
 * `handler = REGISTRY[key] = …`. Null where it binds no plain name.
 */
export function assignedNames(statement: Node): string[] | null {
  const assignment = assignmentOf(statement)
  if (assignment === null) return null
  const names = new Set<string>()
  for (const target of assignmentTargets(assignment)) {
    if (target.type === "identifier") names.add(target.text)
  }
  return names.size === 0 ? null : [...names]
}

/** Each target of an assignment and of the chain it heads, its parentheses looked through. */
export function assignmentTargets(assignment: Node): Node[] {
  const targets: Node[] = []
  for (
    let at: Node | null = assignment;
    at?.type === "assignment";
    at = at.childForFieldName("right")
  ) {
    const left = at.childForFieldName("left")
    if (left !== null) targets.push(throughParentheses(left))
  }
  return targets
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
  return assignedNames(statement) !== null || exportListEdit(statement) !== null
}

/**
 * The expression of a statement that changes `__all__` in place: an augmented assignment
 * (`__all__ += […]`) or a call of one of its methods (`__all__.extend(…)`).
 */
export function exportListEdit(statement: Node): Node | null {
  const [only, ...more] =
    statement.type === "expression_statement" ? writtenChildren(statement) : []
  if (only === undefined || more.length > 0) return null
  if (only.type === "augmented_assignment") {
    return only.childForFieldName("left")?.text === EXPORT_LIST ? only : null
  }
  if (only.type !== "call") return null
  const callee = only.childForFieldName("function")
  if (callee?.type !== "attribute") return null
  return callee.childForFieldName("object")?.text === EXPORT_LIST ? only : null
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

export function isCode(node: Node): boolean {
  return NOT_A_VALUE_TYPES.has(node.type)
}

/** Whether a value is data alone, which a rule reads, rather than code the walk reads. */
export function holdsValue(value: Node): boolean {
  if (isCode(value)) return false
  for (const node of walkDescendants(value)) if (isCode(node)) return false
  return true
}

export { EXPORT_LIST }
