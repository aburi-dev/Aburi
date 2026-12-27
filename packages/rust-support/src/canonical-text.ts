import { type Descent, descend } from "@aburi/core"
import { isComment, operandToken, TokenWriter, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { canonicalNumber, canonicalString, isStringLiteral, NUMBER_TYPES } from "./strings"

/**
 * The code a node holds, or the part of it between `from` and `to`, as one line in one spelling:
 * comments and layout left out, one space between two tokens but where rustfmt writes none, a
 * string as its value whichever escapes and quotes it was written with, a number in lower case
 * without separators, the parentheses that group nothing and the commas rustfmt adds or drops
 * left out. `budget` stops the read once that many UTF-16 units of text are written.
 */
export function canonicalText(
  node: Node,
  from: number = node.startIndex,
  to: number = node.endIndex,
  budget: number = Number.POSITIVE_INFINITY,
): string {
  const writer = new TokenWriter(budget)
  descend(write(node, ALONE, { from, to, unnamed: false }, writer))
  return writer.text
}

/**
 * A type as `canonicalText` writes it, without the names of the parameters of the function pointers
 * in it, which are no part of the type: `fn(x: i32) -> bool` reads `fn(i32) -> bool`.
 */
export function unnamedTypeText(type: Node): string {
  const writer = new TokenWriter(Number.POSITIVE_INFINITY)
  const { startIndex: from, endIndex: to } = type
  descend(write(type, ALONE, { from, to, unnamed: true }, writer))
  return writer.text
}

interface Span {
  readonly from: number
  readonly to: number
  /** Whether a parameter is written as its type alone. */
  readonly unnamed: boolean
}

const CLOSERS: ReadonlySet<string> = new Set([")", "]", ",", ";", ".", "?", "::"])

const OPENERS: ReadonlySet<string> = new Set(["(", "[", ".", "::", "#"])

const OPERAND_END_TYPES: ReadonlySet<string> = new Set([")", "]", "}"])

// The brackets around type arguments and type parameters, which comparisons also spell.
const ANGLE_PARENTS: ReadonlySet<string> = new Set([
  "type_arguments",
  "type_parameters",
  "for_lifetimes",
])

// The operators written against their operand: `&x`, `*x`, `-x`, `!x`, `&mut T`, `&self`.
const PREFIX_PARENTS: ReadonlySet<string> = new Set([
  "reference_expression",
  "reference_type",
  "reference_pattern",
  "pointer_type",
  "self_parameter",
  "unary_expression",
])

// `0..10`, `a..=b` and `..`: rustfmt writes a range's dots against both its bounds.
const RANGE_PARENTS: ReadonlySet<string> = new Set([
  "range_expression",
  "range_pattern",
  "base_field_initializer",
  "remaining_field_pattern",
  "rest_pattern",
])

// The `:` of a type annotation, a field, a label and a bound is written against what precedes it.
const COLON_PARENTS: ReadonlySet<string> = new Set([
  "parameter",
  "const_parameter",
  "let_declaration",
  "field_declaration",
  "field_initializer",
  "field_pattern",
  "const_item",
  "static_item",
  "trait_bounds",
  "for_expression",
  "loop_expression",
  "while_expression",
  "block",
  "closure_parameters",
])

// What the node a text is read of is written in spaces none of its tokens.
const ALONE = ""

// `parent` is the type of the node around: reading `node.parent` descends from the root each time.
function* write(node: Node, parent: string, span: Span, writer: TokenWriter): Descent {
  if (writer.full || node.endIndex <= span.from || node.startIndex >= span.to) return
  if (node.isMissing || isComment(node)) return
  const inside = node.startIndex >= span.from && node.endIndex <= span.to
  if (inside) {
    if (isStringLiteral(node)) {
      writer.push(operandToken(canonicalString(node)))
      return
    }
    if (NUMBER_TYPES.has(node.type)) {
      writer.push(operandToken(canonicalNumber(node.text)))
      return
    }
    if (node.type === "parenthesized_expression") {
      const held = redundantlyParenthesized(node)
      if (held !== null) {
        yield write(held, node.type, span, writer)
        return
      }
    }
  }
  if (node.childCount === 0) {
    writeLeaf(node, parent, writer)
    return
  }
  const declared = span.unnamed && node.type === "parameter" ? node.childForFieldName("type") : null
  if (declared !== null) {
    yield write(declared, node.type, span, writer)
    return
  }
  const children = node.children.filter((child): child is Node => child !== null)
  for (const [index, child] of children.entries()) {
    if (child.type === "," && isLayoutComma(node, children, index)) continue
    yield write(child, node.type, span, writer)
  }
}

const CLOSING_BRACKETS: ReadonlySet<string> = new Set([")", "]", "}", ">"])

// The lists whose one element a comma makes a tuple of: `(a,)` is a tuple, `(a)` its element.
const TUPLES: ReadonlySet<string> = new Set(["tuple_expression", "tuple_type", "tuple_pattern"])

const BLOCK_BODIES: ReadonlySet<string> = new Set(["block", "unsafe_block", "async_block"])

/**
 * Whether the comma at `index` among `parent`'s children is one rustfmt writes or leaves out by
 * the layout it picks: the last of a list before its closing bracket or ending a `where` clause,
 * and a match arm's after a block or ending the match. One that makes a tuple of one element is
 * the code's, as is one a macro's argument holds in its own parentheses.
 */
function isLayoutComma(parent: Node, children: readonly Node[], index: number): boolean {
  const next = children.slice(index + 1).find((child) => !isComment(child))
  if (parent.type === "match_arm") {
    if (next !== undefined) return false
    const body = parent.childForFieldName("value")
    if (body !== null && BLOCK_BODIES.has(body.type)) return true
    let after = parent.nextSibling
    while (after !== null && isComment(after)) after = after.nextSibling
    return after?.type === "}"
  }
  if (next === undefined) return parent.type === "where_clause"
  if (!CLOSING_BRACKETS.has(next.type)) return false
  if (TUPLES.has(parent.type)) return writtenChildren(parent).length > 1
  if (parent.type === "token_tree" && parent.parent?.type === "token_tree") {
    return children[0]?.type !== "(" || children.filter((child) => child.type === ",").length > 1
  }
  return true
}

function writeLeaf(node: Node, parent: string, writer: TokenWriter): void {
  const text = node.text
  if (text.length === 0) return
  const angle = ANGLE_PARENTS.has(parent) && (text === "<" || text === ">")
  const range = RANGE_PARENTS.has(parent) && (text === ".." || text === "..=" || text === "...")
  const boundedRange = range && (parent === "range_expression" || parent === "range_pattern")
  // A closure's parameters are written between bars, `|x|`, against what they hold.
  const bar = parent === "closure_parameters" && text === "|"
  const opensBars = bar && node.previousSibling === null
  const macroBang =
    text === "!" && (parent === "macro_invocation" || parent === "inner_attribute_item")
  writer.push({
    text,
    hugsPrevious:
      CLOSERS.has(text) ||
      (angle && text === "<") ||
      (angle && text === ">") ||
      boundedRange ||
      (bar && !opensBars) ||
      macroBang ||
      (text === ":" && COLON_PARENTS.has(parent)) ||
      (text === "}" && node.previousSibling?.type === "{"),
    hugsNext:
      OPENERS.has(text) ||
      (angle && text === "<") ||
      range ||
      opensBars ||
      (macroBang && parent === "inner_attribute_item") ||
      text === "'" ||
      (PREFIX_PARENTS.has(parent) && !node.isNamed && text !== "mut" && text !== "dyn"),
    endsOperand:
      node.isNamed || OPERAND_END_TYPES.has(text) || macroBang || (angle && text === ">"),
  })
}

// The slots where the grammar takes any expression, so parentheses group nothing there.
const OPEN_SLOTS: ReadonlySet<string> = new Set([
  "arguments",
  "array_expression",
  "block",
  "expression_statement",
  "field_initializer",
  "let_condition",
  "let_declaration",
  "match_arm",
  "parenthesized_expression",
  "return_expression",
  "break_expression",
])

// The slots whose expression the block after it ends, where a struct literal needs its parentheses.
const HEAD_SLOTS: ReadonlySet<string> = new Set([
  "if_expression",
  "while_expression",
  "match_expression",
  "for_expression",
])

/** What a pair of parentheses holds, where they group nothing; null where they do. */
export function redundantlyParenthesized(node: Node): Node | null {
  const parent = node.parent
  if (parent === null || node.hasError) return null
  const held = writtenChildren(node)
  const [inner] = held
  if (held.length !== 1 || inner === undefined) return null
  if (OPEN_SLOTS.has(parent.type)) return inner
  if (HEAD_SLOTS.has(parent.type)) return inner.type === "struct_expression" ? null : inner
  if (parent.type === "index_expression" && writtenChildren(parent)[1]?.id === node.id) {
    return inner
  }
  return groupsNothing(node, inner, parent) ? inner : null
}

const PRIMARY = 12
const UNARY = 11
const COMPARISON = 3

const BINARY_PRECEDENCE: Readonly<Record<string, number>> = {
  "||": 1,
  "&&": 2,
  "==": COMPARISON,
  "!=": COMPARISON,
  "<": COMPARISON,
  "<=": COMPARISON,
  ">": COMPARISON,
  ">=": COMPARISON,
  "|": 4,
  "^": 5,
  "&": 6,
  "<<": 7,
  ">>": 7,
  "+": 8,
  "-": 8,
  "*": 9,
  "/": 9,
  "%": 9,
}

const PRIMARY_TYPES: ReadonlySet<string> = new Set([
  "identifier",
  "self",
  "field_expression",
  "scoped_identifier",
  "index_expression",
  "call_expression",
  "macro_invocation",
  "try_expression",
  "await_expression",
  "integer_literal",
  "float_literal",
  "string_literal",
  "raw_string_literal",
  "char_literal",
  "boolean_literal",
  "parenthesized_expression",
  "tuple_expression",
  "array_expression",
  "unit_expression",
])

// How tightly an expression binds, as Rust's reference orders its operators; null for one whose
// parentheses are never dropped, a cast's among them, whose `<` a comparison after it would open.
function precedenceOf(node: Node): number | null {
  switch (node.type) {
    case "binary_expression":
      return BINARY_PRECEDENCE[node.childForFieldName("operator")?.type ?? ""] ?? null
    case "unary_expression":
    case "reference_expression":
      return UNARY
    default:
      return PRIMARY_TYPES.has(node.type) ? PRIMARY : null
  }
}

// An operand's parentheses group nothing when what they hold binds tighter than the operator, or as
// tightly on its left, every binary operator but a comparison associating to the left.
function groupsNothing(operand: Node, inner: Node, operator: Node): boolean {
  const outer = PARENT_PRECEDENCE.has(operator.type) ? precedenceOf(operator) : null
  const held = precedenceOf(inner)
  if (outer === null || held === null) return false
  if (held > outer) return true
  if (held < outer || operator.type !== "binary_expression" || outer === COMPARISON) return false
  return operator.childForFieldName("left")?.id === operand.id
}

const PARENT_PRECEDENCE: ReadonlySet<string> = new Set([
  "binary_expression",
  "unary_expression",
  "reference_expression",
])
