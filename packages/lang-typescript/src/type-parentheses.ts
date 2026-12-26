import { parentOf } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { firstNonCommentChild, heldInParentheses, leadingOperatorOperand } from "./ast-helpers"

/**
 * The type a pair of parentheses holds when it reads the same without them: a type that binds
 * tighter than any operator, anywhere; an operand its operator would group alike; and any type in a
 * slot that takes one whole, such as an annotation, a type argument or a conditional's branch.
 */
export function redundantTypeParentheses(node: Node): Node | null {
  const held = typeInParentheses(node)
  if (held === null) return null
  const slot = slotOf(node)
  const parent = parentOf(slot)
  return parent !== null && isGroupedAlike(parent, slot, reduced(held)) ? held : null
}

/** The one type a pair of parentheses holds, whatever it groups. */
export function typeInParentheses(node: Node): Node | null {
  return node.type === "parenthesized_type" ? heldInParentheses(node) : null
}

export function isPrimaryType(node: Node): boolean {
  return PRIMARY_TYPE_TYPES.has(node.type)
}

/**
 * The operand to write between parentheses whether or not the source does, as formatters do: an
 * intersection inside a union, an `infer` with a constraint inside either, a `typeof` that is
 * indexed or an array's element, a `keyof` of a `keyof`, a spread of an operator's type, and a
 * function type whose `infer` constraint would run into the conditional it is tested in.
 */
export function clarifiedTypeOperand(parent: Node, child: Node): Node | null {
  if (!CLARIFIED_PARENTS.has(parent.type)) return null
  const slot = slotOf(child)
  const outer = parentOf(slot)
  if (outer === null) return null
  let operand = reduced(child)
  for (let held = redundantTypeParentheses(operand); held !== null; ) {
    operand = reduced(held)
    held = redundantTypeParentheses(operand)
  }
  return needsClarifying(outer, slot, operand) ? operand : null
}

const CLARIFIED_PARENTS: ReadonlySet<string> = new Set([
  "union_type",
  "intersection_type",
  "array_type",
  "lookup_type",
  "index_type_query",
  "rest_type",
  "conditional_type",
  "constructor_type",
])

function needsClarifying(parent: Node, slot: Node, operand: Node): boolean {
  switch (parent.type) {
    case "union_type":
      if (isConstrainedInfer(operand)) return true
      return (
        asWritten(operand).type === "intersection_type" &&
        !opensMisread(operand) &&
        !closesMisread(operand)
      )
    case "intersection_type":
      return isConstrainedInfer(operand)
    case "array_type":
    case "lookup_type":
      return operand.type === "type_query" && isFirst(parent, slot)
    case "index_type_query":
      return operand.type === "index_type_query"
    case "rest_type":
      return operand.type !== "infer_type" && ![PRIMARY, UNKNOWN].includes(typeLevelOf(operand))
    case "conditional_type":
      return isTestedAgainst(parent, slot) && isConstrainedInfer(returnedType(operand))
    default:
      return false
  }
}

function isGroupedAlike(parent: Node, slot: Node, held: Node): boolean {
  const level = typeLevelOf(held)
  if (level === PRIMARY) return true
  if (level === UNKNOWN) return false
  switch (parent.type) {
    case "union_type":
      if (isConstrainedInfer(held)) return true
      return level > UNION || (level === UNION && isFirst(parent, slot))
    case "intersection_type":
      if (isConstrainedInfer(held)) return true
      return level > INTERSECTION || (level === INTERSECTION && isFirst(parent, slot))
    case "index_type_query":
    case "readonly_type":
      return level === OPERATOR
    case "lookup_type":
      return !isFirst(parent, slot)
    case "conditional_type":
      if (parent.childForFieldName("left")?.id === slot.id) return level >= UNION
      return !isTestedAgainst(parent, slot) || closesBeforeQuestion(held)
    case "infer_type":
      return !isConditional(held)
    case "type_annotation":
      // `(): () => void => f` reads as one arrow returning another's type, and formatters keep the
      // parentheses.
      return !(held.type === "function_type" && parentOf(parent)?.type === "arrow_function")
    default:
      return WHOLE_TYPE_PARENTS.has(parent.type)
  }
}

// Every type written directly in one of these is a slot that takes any type.
const WHOLE_TYPE_PARENTS: ReadonlySet<string> = new Set([
  "type_alias_declaration",
  "opting_type_annotation",
  "omitting_type_annotation",
  "type_arguments",
  "tuple_type",
  "rest_type",
  "function_type",
  "constructor_type",
  "constraint",
  "default_type",
  "mapped_type_clause",
  "template_type",
  "type_predicate",
  "as_expression",
  "satisfies_expression",
])

function isTestedAgainst(conditional: Node, slot: Node): boolean {
  return conditional.childForFieldName("right")?.id === slot.id
}

// A conditional there would take the `?`, and a function type is read up to the end of what it
// returns.
function closesBeforeQuestion(held: Node): boolean {
  if (isConditional(held)) return false
  const returned = returnedType(held)
  return returned === null || (!isConditional(returned) && !isConstrainedInfer(returned))
}

function returnedType(type: Node): Node | null {
  if (!FUNCTION_TYPES.has(type.type)) return null
  let returned = type
  for (;;) {
    const isFunction = FUNCTION_TYPES.has(returned.type)
    const held = isFunction ? writtenReturnType(returned) : redundantTypeParentheses(returned)
    if (held === null) return isFunction ? null : returned
    returned = held
  }
}

function writtenReturnType(type: Node): Node | null {
  return type.childForFieldName("return_type") ?? type.childForFieldName("type")
}

const FUNCTION_TYPES: ReadonlySet<string> = new Set(["function_type", "constructor_type"])

function isConstrainedInfer(type: Node | null): boolean {
  const constraint = constraintOf(type)
  return constraint !== null && constraint.type !== "conditional_type"
}

// `infer U extends A extends B ? C : D` tests an `infer` constrained by `A`, and the grammar reads
// the whole conditional as the constraint.
function isConditional(type: Node): boolean {
  return [asWritten(type).type, constraintOf(type)?.type].includes("conditional_type")
}

function constraintOf(type: Node | null): Node | null {
  if (type?.type !== "infer_type") return null
  const [, constraint] = type.namedChildren.filter((child) => child?.isExtra === false)
  return constraint ?? null
}

// The parentheses around a pair of them, and the `|` or `&` written before a lone operand, stand in
// the slot of what they hold, and so does a constructor type the grammar ends too early.
function slotOf(node: Node): Node {
  let slot = node
  for (let parent = parentOf(slot); parent !== null; parent = parentOf(slot)) {
    if (
      parent.type !== "parenthesized_type" &&
      leadingOperatorOperand(parent) === null &&
      !endsTooEarly(parent)
    ) {
      break
    }
    slot = parent
  }
  return slot
}

// `new () => A | B` builds an `A | B`, and the grammar reads it as `(new () => A) | B`.
function endsTooEarly(type: Node): boolean {
  const parent = parentOf(type)
  if (type.type !== "constructor_type" || parent === null) return false
  return OPERATOR_TYPES.has(parent.type) && isFirst(parent, type)
}

function reduced(type: Node): Node {
  let operand = type
  for (let held = leadingOperatorOperand(operand); held !== null; ) {
    operand = held
    held = leadingOperatorOperand(operand)
  }
  return operand
}

function isFirst(parent: Node, child: Node): boolean {
  return firstNonCommentChild(parent)?.id === child.id
}

const UNKNOWN = -1
const LOOSEST = 0
const UNION = 1
const INTERSECTION = 2
const OPERATOR = 3
const PRIMARY = 4

function typeLevelOf(type: Node): number {
  if (isPrimaryType(type) || type.type === "type_query") return PRIMARY
  // Whatever operator follows the constraint of an `infer` is read into it.
  if (constraintOf(lastOperand(type)) !== null) return LOOSEST
  const written = asWritten(type)
  if (firstOperand(written).type === "constructor_type") return LOOSEST
  return TYPE_LEVELS.get(written.type) ?? UNKNOWN
}

const TYPE_LEVELS: ReadonlyMap<string, number> = new Map([
  ["union_type", UNION],
  ["intersection_type", INTERSECTION],
  ["conditional_type", LOOSEST],
  ["function_type", LOOSEST],
  ["constructor_type", LOOSEST],
  ["index_type_query", OPERATOR],
  ["readonly_type", OPERATOR],
  ["infer_type", OPERATOR],
])

/**
 * The type a `readonly` is read over, where TypeScript applies it to the first operand alone: the
 * grammar reads `readonly A[] | B` as `readonly (A[] | B)`.
 */
export function misreadOperand(type: Node): Node | null {
  if (type.type !== "readonly_type") return null
  const operand = firstNonCommentChild(type)
  return operand !== null && OPERATOR_TYPES.has(operand.type) ? operand : null
}

function asWritten(type: Node): Node {
  return misreadOperand(type) ?? type
}

/** What a union, an intersection or a conditional opens with, through those nested in it. */
export function firstOperand(type: Node): Node {
  let operand = type
  while (OPERATOR_TYPES.has(operand.type)) {
    const first = firstNonCommentChild(operand)
    if (first === null) return operand
    operand = first
  }
  return operand
}

// What a union, an intersection or a prefix operator ends with, through those nested in it.
function lastOperand(type: Node): Node {
  let operand = type
  while (ENDS_IN_AN_OPERAND.has(operand.type)) {
    const last = operand.namedChildren.findLast((child) => child !== null && !child.isExtra)
    if (last == null) return operand
    operand = last
  }
  return operand
}

const ENDS_IN_AN_OPERAND: ReadonlySet<string> = new Set([
  "union_type",
  "intersection_type",
  "index_type_query",
  "readonly_type",
])

const OPERATOR_TYPES: ReadonlySet<string> = new Set([
  "union_type",
  "intersection_type",
  "conditional_type",
])

// Whether an operand opens with a constructor type or a `readonly` that the grammar gives another
// extent, so that parentheses around the operand would not close where the program does.
function opensMisread(operand: Node): boolean {
  if (firstOperand(operand).type === "constructor_type") return true
  let outer = operand
  let parent = parentOf(outer)
  while (parent !== null && OPERATOR_TYPES.has(parent.type)) {
    if (!isFirst(parent, outer)) return false
    outer = parent
    parent = parentOf(outer)
  }
  return parent !== null && misreadOperand(parent) !== null
}

// Whether an operand ends with a `readonly` or the constraint of an `infer` that the grammar reads
// over what follows the operand.
function closesMisread(operand: Node): boolean {
  let last = asWritten(operand)
  while (OPERATOR_TYPES.has(last.type) && last.type !== "conditional_type") {
    const next = last.namedChildren.findLast((child) => child !== null && !child.isExtra)
    if (next == null) return false
    last = next
  }
  return misreadOperand(last) !== null || isConditional(last)
}

const PRIMARY_TYPE_TYPES: ReadonlySet<string> = new Set([
  "type_identifier",
  "nested_type_identifier",
  "generic_type",
  "predefined_type",
  "literal_type",
  "template_literal_type",
  "this_type",
  "object_type",
  "tuple_type",
  "array_type",
  "lookup_type",
  "parenthesized_type",
])
