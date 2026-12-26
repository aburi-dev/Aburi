import { unwrapValue } from "@aburi/core"
import { childrenBelow, Unread } from "@aburi/tree-sitter-support"
import type { ExtractionContext, SymbolCandidate, WrittenSourceRange } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { writtenEndRow } from "./component-scripts"
import { arrowBodyTop, arrowReadingOf } from "./typed-tag"

export function bodyNodesOf(symbol: SymbolCandidate<Node>): Node[] {
  const out: Node[] = symbol.bodyNode === null ? [] : [symbol.bodyNode]
  for (const declaration of symbol.mergedDeclarations ?? []) {
    if (declaration.bodyNode !== null) out.push(declaration.bodyNode)
  }
  return out
}

export function makeSourceRange(node: Node, ctx: ExtractionContext): WrittenSourceRange {
  return {
    file: ctx.file.path,
    startLine: node.startPosition.row + 1,
    endLine: writtenEndRow(node) + 1,
    startColumn: null,
    endColumn: null,
  }
}

const FUNCTION_VALUE_TYPES: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_expression",
  "generator_function",
])

export function asFunctionValue(node: Node): Node | null {
  const value = unwrapValue(node)
  return FUNCTION_VALUE_TYPES.has(value.type) ? value : arrowReadingOf(value)
}

/** The node a function's body is walked and described by. */
export function functionBodyOf(fn: Node): Node | null {
  return arrowBodyTop(fn) ?? fn.childForFieldName("body")
}

/** The node that spans a function as TypeScript reads it. */
export function functionExtentOf(fn: Node): Node {
  return arrowBodyTop(fn) ?? fn
}

/** `a.b = c.d = value`: the value, and each target it is assigned to, outermost first. */
export interface AssignedValue {
  readonly value: Node
  readonly targets: readonly Node[]
}

export function assignedValueOf(expression: Node): AssignedValue {
  const targets: Node[] = []
  let value = expression
  for (;;) {
    const assignment = unwrapValue(value)
    if (assignment.type !== "assignment_expression") return { value, targets }
    const target = assignment.childForFieldName("left")
    const right = assignment.childForFieldName("right")
    if (target === null || right === null) return { value, targets }
    targets.push(target)
    value = right
  }
}

/** What a declarator holds: its initializer, or the value that one assigns on the way. */
export function heldValueOf(declarator: Node): Node | null {
  const initializer = declarator.childForFieldName("value")
  return initializer === null ? null : assignedValueOf(initializer).value
}

export function objectLiteralOf(value: Node): Node | null {
  const inner = unwrapValue(value)
  return inner.type === "object" ? inner : null
}

export function asClassValue(node: Node): Node | null {
  const value = unwrapValue(node)
  return value.type === "class" ? value : null
}

export function hasErrorChild(node: Node): boolean {
  return node.children.some(
    (child) => child !== null && (child.type === "ERROR" || child.isMissing),
  )
}

export function hasChildOfType(node: Node, typeName: string): boolean {
  for (const child of node.children) {
    if (child !== null && child.type === typeName) return true
  }
  return false
}

export function findChild(node: Node, typeName: string): Node | null {
  for (const child of node.namedChildren) {
    if (child !== null && child.type === typeName) return child
  }
  return null
}

export function throughParentheses(node: Node): Node {
  let cursor = node
  while (cursor.type === "parenthesized_expression" && !hasErrorChild(cursor)) {
    const [only, ...rest] = cursor.namedChildren.filter(
      (child): child is Node => child !== null && child.type !== "comment",
    )
    if (only === undefined || rest.length > 0 || hasErrorChild(only)) return cursor
    cursor = only
  }
  return cursor
}

// A formatter writes `|` before a union's first member when it breaks it over lines; the grammar
// admits a leading `&` alike, and gives either form a level of its own.
export function leadingOperatorOperand(node: Node): Node | null {
  const operator = LEADING_OPERATORS.get(node.type)
  if (operator === undefined) return null
  const [first, operand] = node.children.filter((child) => !child.isExtra)
  if (first?.type !== operator || operand === undefined || operand.isMissing) return null
  return operand
}

export function hasLeadingOperator(type: string): boolean {
  return LEADING_OPERATORS.has(type)
}

const LEADING_OPERATORS: ReadonlyMap<string, string> = new Map([
  ["union_type", "|"],
  ["intersection_type", "&"],
])

/**
 * The one expression or type a pair of parentheses holds. Null for a pair the grammar repaired, or
 * one around what it repaired, which are kept as written.
 */
export function heldInParentheses(node: Node): Node | null {
  if (hasErrorChild(node)) return null
  let held: Node | null = null
  for (const child of node.children) {
    if (child === null || child.type === "comment" || !child.isNamed) continue
    if (child.isExtra || held !== null) return null
    held = child
  }
  return held !== null && !hasErrorChild(held) ? held : null
}

// A lone string is a directive (`"use client"`) or evaluates to nothing; either way it runs no code.
export function isDirective(statement: Node): boolean {
  if (statement.type !== "expression_statement") return false
  const parts = statement.namedChildren.filter(
    (child): child is Node => child !== null && child.type !== "comment",
  )
  return parts.length === 1 && parts[0]?.type === "string"
}

/**
 * An empty statement among others does nothing: it is the `;` a formatter leaving semicolons out
 * writes before a line that would join the one above. Before a lone string it is what keeps that
 * string from being a directive.
 */
export function isIdleStatement(statement: Node): boolean {
  if (statement.type !== "empty_statement") return false
  if (!listsStatements(statement.parent)) return false
  let next = statement.nextNamedSibling
  while (next?.type === "comment") next = next.nextNamedSibling
  return next === null || !isDirective(next)
}

export function listsStatements(node: Node | null): boolean {
  return node !== null && STATEMENT_LIST_TYPES.has(node.type)
}

const STATEMENT_LIST_TYPES: ReadonlySet<string> = new Set([
  "statement_block",
  "program",
  "switch_case",
  "switch_default",
])

export function firstNonCommentChild(node: Node): Node | null {
  for (const child of node.namedChildren) {
    if (child === null || child.type === "comment") continue
    return child
  }
  return null
}

export interface WalkOptions {
  anonymous?: boolean
  descend?: (node: Node) => boolean
}

export function* walkDescendants(root: Node, options: WalkOptions = {}): Iterable<Node> {
  const { anonymous = false, descend } = options
  const unread = new Unread([root])
  for (const node of unread) {
    yield node
    if (descend === undefined || descend(node)) {
      unread.add(anonymous ? node.children : childrenBelow(node))
    }
  }
}

export interface ThrownValue {
  /** The value, or the class it is made of by `new`. */
  node: Node
  viaNew: boolean
  /** What a class is made with, where `new` lists it. */
  madeWith: Node | null
}

export function thrownValue(throwNode: Node): ThrownValue | null {
  const argument = firstNonCommentChild(throwNode)
  if (argument === null) return null
  if (argument.type === "new_expression") {
    const ctor = argument.childForFieldName("constructor")
    const madeWith = argument.childForFieldName("arguments")
    if (ctor !== null) return { node: ctor, viaNew: true, madeWith }
  }
  return { node: argument, viaNew: false, madeWith: null }
}

export const AMBIENT_DECLARATION_TYPE = "ambient_declaration"

export function inAmbientContext(node: Node): boolean {
  for (let cursor = node.parent; cursor !== null; cursor = cursor.parent) {
    if (cursor.type === AMBIENT_DECLARATION_TYPE) return true
    if (cursor.type === "program") return false
  }
  return false
}

export function nameFieldText(node: Node): string | null {
  const name = node.childForFieldName("name")
  if (name === null) return null
  const text = name.text
  return text.length > 0 ? text : null
}

/** `export = value`, whose `=` is the statement's own token: `export import A = B` holds it lower. */
export function isExportAssignment(statement: Node | null): statement is Node {
  return statement?.type === "export_statement" && hasChildOfType(statement, "=")
}

export function statementParent(node: Node): Node | null {
  const parent = node.parent
  if (parent !== null && parent.type === AMBIENT_DECLARATION_TYPE) return parent.parent
  return parent
}

const NAME_TYPES: ReadonlySet<string> = new Set([
  "identifier",
  "type_identifier",
  "property_identifier",
])

const DOTTED_NAME_FIELDS: ReadonlyMap<string, { qualifier: string; name: string }> = new Map([
  ["nested_identifier", { qualifier: "object", name: "property" }],
  ["nested_type_identifier", { qualifier: "module", name: "name" }],
  ["member_expression", { qualifier: "object", name: "property" }],
])

// Read off the name's parts rather than its text, which keeps the spaces and comments around a `.`.
export function dottedName(node: Node | null): string | null {
  const names: string[] = []
  let at = node
  while (at !== null && !NAME_TYPES.has(at.type)) {
    const fields = DOTTED_NAME_FIELDS.get(at.type)
    if (fields === undefined) return null
    const name = at.childForFieldName(fields.name)
    if (name === null || !NAME_TYPES.has(name.type)) return null
    names.push(name.text)
    at = at.childForFieldName(fields.qualifier)
  }
  return at === null ? null : [at.text, ...names.reverse()].join(".")
}
