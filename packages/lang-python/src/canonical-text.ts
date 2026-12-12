import type { Node } from "web-tree-sitter"
import { isComment, writtenChildren } from "./ast"
import { canonicalNumber, canonicalString } from "./strings"

/**
 * The code a node holds, or the part of it between `from` and `to`, as one line in one spelling:
 * comments and layout left out, one space between two tokens but where Python reads none, a
 * string as its value, a number in lower case, the parentheses a slot taking any expression
 * does not need left out, and a comma before a closing bracket left out unless it makes a tuple.
 * `budget` stops the read once that many UTF-16 units of text are written.
 */
export function canonicalText(
  node: Node,
  from: number = node.startIndex,
  to: number = node.endIndex,
  budget: number = Number.POSITIVE_INFINITY,
): string {
  const writer = new TokenWriter(budget)
  write(node, { from, to }, writer)
  return writer.text
}

interface Span {
  readonly from: number
  readonly to: number
}

interface Token {
  readonly text: string
  /** A space before this token is left out. */
  readonly hugsPrevious: boolean
  /** A space before the next token is left out. */
  readonly hugsNext: boolean
  /** A name, a literal or a closing bracket: a `(` or `[` after it is a call or a subscript. */
  readonly endsOperand: boolean
}

class TokenWriter {
  #text = ""
  #last: Token | null = null
  readonly #budget: number

  constructor(budget: number) {
    this.#budget = budget
  }

  get full(): boolean {
    return this.#text.length >= this.#budget
  }

  get text(): string {
    return this.#text
  }

  push(token: Token): void {
    if (token.text.length === 0) return
    const last = this.#last
    if (last !== null && !hugs(last, token)) this.#text += " "
    this.#text += token.text
    this.#last = token
  }
}

function hugs(before: Token, after: Token): boolean {
  if (before.hugsNext || after.hugsPrevious) return true
  return (after.text === "(" || after.text === "[") && before.endsOperand
}

const CLOSERS: ReadonlySet<string> = new Set([")", "]", "}", ",", ":", ".", ";"])

const OPENERS: ReadonlySet<string> = new Set(["(", "[", "{", "."])

const OPERAND_END_TYPES: ReadonlySet<string> = new Set([")", "]", "}"])

// A prefix operator, and the `*` or `**` that unpacks or collects, read with what follows.
const UNARY_PARENTS: ReadonlySet<string> = new Set([
  "unary_operator",
  "list_splat",
  "dictionary_splat",
  "list_splat_pattern",
  "dictionary_splat_pattern",
  "splat_pattern",
  "splat_type",
])

// `name=value` in a call or an untyped parameter's default is written without spaces.
const TIGHT_EQUALS_PARENTS: ReadonlySet<string> = new Set(["keyword_argument", "default_parameter"])

function write(node: Node, span: Span, writer: TokenWriter): void {
  if (writer.full || node.endIndex <= span.from || node.startIndex >= span.to) return
  if (node.isMissing || isComment(node) || node.type === "line_continuation") return
  const inside = node.startIndex >= span.from && node.endIndex <= span.to
  if (inside) {
    if (node.type === "string") {
      writer.push(operand(canonicalString(node, (expression) => canonicalText(expression))))
      return
    }
    if (node.type === "integer" || node.type === "float") {
      writer.push(operand(canonicalNumber(node.text)))
      return
    }
    if (node.type === "parenthesized_expression") {
      const held = redundantlyParenthesized(node)
      if (held !== null) {
        write(held, span, writer)
        return
      }
    }
  }
  if (node.childCount === 0) {
    writeLeaf(node, writer)
    return
  }
  const children = node.children.filter((child): child is Node => child !== null)
  const statements = node.type === "block" || node.type === "module"
  let wroteStatement = false
  children.forEach((child, index) => {
    if (child.type === "," && isDroppedComma(node, children, index)) return
    if (statements && child.isNamed && !isComment(child)) {
      if (wroteStatement) writer.push(SEMICOLON)
      wroteStatement = true
    }
    write(child, span, writer)
  })
}

const SEMICOLON: Token = { text: ";", hugsPrevious: true, hugsNext: false, endsOperand: false }

function writeLeaf(node: Node, writer: TokenWriter): void {
  const text = node.text
  if (text.length === 0) return
  const parent = node.parent?.type ?? ""
  // A relative import's dots are a prefix of the module, not an access.
  const prefixDot = parent === "import_prefix"
  const tightEquals = text === "=" && TIGHT_EQUALS_PARENTS.has(parent)
  const sliceColon = text === ":" && parent === "slice"
  writer.push({
    text,
    hugsPrevious: (CLOSERS.has(text) && !prefixDot) || tightEquals,
    hugsNext:
      (OPENERS.has(text) && !prefixDot) ||
      (text === "@" && parent === "decorator") ||
      (UNARY_PARENTS.has(parent) && !node.isNamed) ||
      tightEquals ||
      sliceColon,
    endsOperand: node.isNamed || OPERAND_END_TYPES.has(text),
  })
}

function operand(text: string): Token {
  return { text, hugsPrevious: false, hugsNext: false, endsOperand: true }
}

// A trailing comma a formatter adds or drops; one that makes a tuple of one element stays.
function isDroppedComma(parent: Node, children: readonly Node[], index: number): boolean {
  const next = children.slice(index + 1).find((child) => !isComment(child))
  if (next !== undefined && !CLOSING.has(next.type)) return false
  if (
    parent.type === "tuple" ||
    parent.type === "pattern_list" ||
    parent.type === "tuple_pattern"
  ) {
    return writtenChildren(parent).length > 1
  }
  if (parent.type === "expression_list") return writtenChildren(parent).length > 1
  if (parent.type === "subscript") return parent.childrenForFieldName("subscript").length > 1
  return next !== undefined
}

const CLOSING: ReadonlySet<string> = new Set([")", "]", "}"])

// The slots where the grammar takes any expression, so parentheses group nothing there and a
// formatter adds them to break a long line.
const OPEN_SLOTS: ReadonlySet<string> = new Set([
  "argument_list",
  "expression_statement",
  "return_statement",
  "assignment",
  "augmented_assignment",
  "if_statement",
  "elif_clause",
  "while_statement",
  "for_statement",
  "for_in_clause",
  "if_clause",
  "keyword_argument",
  "list",
  "set",
  "pair",
  "subscript",
  "slice",
  "parenthesized_expression",
  "raise_statement",
  "assert_statement",
  "with_item",
  "interpolation",
  "decorator",
  "case_clause",
  "match_statement",
  "default_parameter",
  "typed_default_parameter",
  "lambda",
  "conditional_expression",
  "expression_list",
  "type",
  "delete_statement",
])

// Parentheses that make what they hold something else stay: a generator, a `yield`, a starred
// item, an empty pair (the empty tuple), and one around a name an assignment targets.
const MEANINGFUL_INSIDE: ReadonlySet<string> = new Set([
  "yield",
  "list_splat",
  "named_expression",
  "conditional_expression",
  "lambda",
  "expression_list",
])

export function redundantlyParenthesized(node: Node): Node | null {
  const parent = node.parent
  if (parent === null || node.hasError) return null
  const held = writtenChildren(node)
  const [inner] = held
  if (held.length !== 1 || inner === undefined) return null
  if (!OPEN_SLOTS.has(parent.type)) return groupsNothing(node, inner, parent) ? inner : null
  if (MEANINGFUL_INSIDE.has(inner.type) && parent.type !== "parenthesized_expression") {
    return null
  }
  return inner
}

const PRIMARY = 16

const BINARY_PRECEDENCE: Readonly<Record<string, number>> = {
  "|": 7,
  "^": 8,
  "&": 9,
  "<<": 10,
  ">>": 10,
  "+": 11,
  "-": 11,
  "*": 12,
  "@": 12,
  "/": 12,
  "//": 12,
  "%": 12,
  "**": 14,
}

const PRIMARY_TYPES: ReadonlySet<string> = new Set([
  "identifier",
  "attribute",
  "subscript",
  "call",
  "integer",
  "float",
  "string",
  "concatenated_string",
  "true",
  "false",
  "none",
  "ellipsis",
  "list",
  "dictionary",
  "set",
  "tuple",
  "list_comprehension",
  "dictionary_comprehension",
  "set_comprehension",
  "generator_expression",
  "parenthesized_expression",
])

// How tightly an expression binds, as Python's grammar orders its operators; null for one whose
// parentheses are never dropped.
function precedenceOf(node: Node): number | null {
  switch (node.type) {
    case "boolean_operator":
      return node.childForFieldName("operator")?.type === "or" ? 3 : 4
    case "not_operator":
      return 5
    case "comparison_operator":
      return 6
    case "binary_operator":
      return BINARY_PRECEDENCE[node.childForFieldName("operator")?.type ?? ""] ?? null
    case "unary_operator":
      return 13
    case "await":
      return 15
    default:
      return PRIMARY_TYPES.has(node.type) ? PRIMARY : null
  }
}

// An operand's parentheses group nothing when what they hold binds tighter than the operator, or
// as tightly on the side the operator associates to: `(a * b) + c`, `(a + b) + c`, `a ** (b ** c)`.
function groupsNothing(operand: Node, inner: Node, operator: Node): boolean {
  const outer = precedenceOf(operator)
  const held = precedenceOf(inner)
  if (outer === null || outer === PRIMARY || held === null) return false
  if (held > outer) return true
  if (held < outer) return false
  if (operator.type === "unary_operator" || operator.type === "not_operator") return true
  if (operator.type !== "binary_operator" && operator.type !== "boolean_operator") return false
  const side = outer === BINARY_PRECEDENCE["**"] ? "right" : "left"
  return operator.childForFieldName(side)?.id === operand.id
}
