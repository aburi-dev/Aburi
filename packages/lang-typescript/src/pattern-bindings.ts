import { parentOf, Unread } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

/** The evidence on each binding a destructuring declaration makes. */
export const DESTRUCTURED_BINDING_DERIVED_BY = "destructured-binding"

export function isBindingPattern(node: Node): boolean {
  return node.type === "object_pattern" || node.type === "array_pattern"
}

export type Unmodelled = "skip" | ((node: Node) => never)

export function collectPatternBindings(pattern: Node, unmodelled: Unmodelled): Node[] {
  const bound: Node[] = []
  const unread = new Unread<PatternPart>([{ node: pattern, repaired: false }])
  for (const { node, repaired } of unread) {
    const type = repaired ? (EXPRESSION_SPELLING.get(node.type) ?? node.type) : node.type
    if (BOUND_NAMES.has(type)) {
      bound.push(node)
    } else if (type !== "comment") {
      const parts = partsBinding(node, type)
      if (parts !== null) {
        unread.add(parts.map((part) => ({ node: part, repaired })))
        continue
      }
      if (unmodelled !== "skip") unmodelled(node)
      const operand = isRepairedPattern(node) ? node.namedChild(0) : null
      if (operand !== null) unread.add([{ node: operand, repaired: true }])
    }
  }
  return bound
}

/**
 * What `pattern` holds beside the way to `bound`, a name it binds: what it binds and reads for its
 * other names. What a list writes ahead of the name stays counted by the commas after it, and a rest
 * holds whatever an object's other names leave.
 */
export function besideBinding(bound: Node, pattern: Node): Node[] {
  const beside: Node[] = []
  let node = bound
  while (node.id !== pattern.id) {
    const parent = parentOf(node)
    if (parent === null) break
    const { type } = parent
    if (type === "array_pattern" || (type === "object_pattern" && node.type !== "rest_pattern")) {
      const listed = type === "array_pattern"
      for (const sibling of parent.children) {
        if (sibling === null || sibling.id === node.id) continue
        const after = sibling.startIndex > node.startIndex
        if (sibling.isNamed || (listed && after && sibling.type === ",")) beside.push(sibling)
      }
    }
    node = parent
  }
  return beside
}

interface PatternPart {
  readonly node: Node
  /** Whether it is inside a pattern the grammar read as an expression. */
  readonly repaired: boolean
}

const BOUND_NAMES: ReadonlySet<string> = new Set([
  "identifier",
  "shorthand_property_identifier_pattern",
])

/** The parts of a pattern that bind names, or null for a node that is none. */
function partsBinding(node: Node, type: string): Node[] | null {
  switch (type) {
    case "object_pattern":
    case "array_pattern":
      return node.namedChildren
    case "pair_pattern":
      return present(node.childForFieldName("value"))
    case "assignment_pattern":
    case "object_assignment_pattern":
      // `left` is the binding; `right` is a default expression evaluated elsewhere.
      return present(node.childForFieldName("left") ?? node.namedChild(0))
    case "rest_pattern":
      return present(node.namedChild(0))
    default:
      return null
  }
}

function present(node: Node | null): Node[] {
  return node === null ? [] : [node]
}

export function isRepairedPattern(node: Node): boolean {
  if (node.type !== "non_null_expression") return false
  const bang = node.lastChild
  if (bang === null || bang.type !== "!" || !bang.isMissing) return false
  const operand = node.namedChild(0)
  return operand !== null && (operand.type === "array" || operand.type === "object")
}

/**
 * The targets an assignment to `target` writes: itself, or each of those in the pattern it is,
 * whichever way the grammar read that pattern.
 */
export function assignedTargets(target: Node): Node[] {
  const targets: Node[] = []
  const unread = new Unread([target])
  for (const node of unread) {
    const parts = TARGET_WRAPPERS.has(node.type)
      ? node.namedChildren
      : partsBinding(node, EXPRESSION_SPELLING.get(node.type) ?? node.type)
    if (parts === null) targets.push(node)
    else unread.add(parts)
  }
  return targets
}

const TARGET_WRAPPERS: ReadonlySet<string> = new Set([
  "parenthesized_expression",
  "non_null_expression",
])

const EXPRESSION_SPELLING: ReadonlyMap<string, string> = new Map([
  ["array", "array_pattern"],
  ["object", "object_pattern"],
  ["pair", "pair_pattern"],
  ["shorthand_property_identifier", "shorthand_property_identifier_pattern"],
  ["assignment_expression", "assignment_pattern"],
  ["spread_element", "rest_pattern"],
])
