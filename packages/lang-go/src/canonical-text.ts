import { type Descent, descend } from "@aburi/core"
import {
  isComment,
  operandToken,
  shortOrLongEscape,
  type Token,
  TokenWriter,
  writtenChildren,
  writtenText,
} from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { declaredNames } from "./ast"
import { canonicalNumber, canonicalString, isStringLiteral } from "./strings"

/**
 * The code a node holds, or the part of it between `from` and `to`, as one line in one spelling:
 * comments and layout left out, one space between two tokens but where Go reads none, statements
 * joined by `;`, a string as its value whichever quotes it was written with, a number in lower case
 * without separators, and the parentheses that group nothing left out. `budget` stops the read once
 * that many UTF-16 units of text are written; `iota`, where given, is written for each `iota`.
 */
export function canonicalText(
  node: Node,
  from: number = node.startIndex,
  to: number = node.endIndex,
  budget: number = Number.POSITIVE_INFINITY,
  iota: number | null = null,
): string {
  const writer = new TokenWriter(budget)
  descend(write(node, ALONE, { from, to, iota, unnamed: false }, writer))
  return writer.text
}

/**
 * A type as `canonicalText` writes it, without the names of the parameters and the results of the
 * functions in it, which are no part of the type: `func(ctx context.Context, a, b string) (n int)`
 * reads `func(context.Context, string, string) int`.
 */
export function unnamedTypeText(type: Node): string {
  const writer = new TokenWriter(Number.POSITIVE_INFINITY)
  const { startIndex: from, endIndex: to } = type
  descend(write(type, ALONE, { from, to, iota: null, unnamed: true }, writer))
  return writer.text
}

interface Span {
  readonly from: number
  readonly to: number
  readonly iota: number | null
  /** Whether a parameter is written as its type alone. */
  readonly unnamed: boolean
}

const CLOSERS: ReadonlySet<string> = new Set([")", "]", ",", ";", ".", ":", "++", "--"])

const OPENERS: ReadonlySet<string> = new Set(["(", "[", "."])

const OPERAND_END_TYPES: ReadonlySet<string> = new Set([")", "]", "}"])

// A prefix operator and the parts of a type written against what follows them.
const PREFIX_PARENTS: ReadonlySet<string> = new Set([
  "unary_expression",
  "pointer_type",
  "negated_type",
])

// The `]` of `[]T`, `[n]T` and `map[K]V` is written against the element type.
const TYPE_BRACKET_PARENTS: ReadonlySet<string> = new Set([
  "slice_type",
  "array_type",
  "implicit_length_array_type",
  "map_type",
])

// The keywords written against the bracket after them: `map[K]V`, `struct{…}`, `func(…)`.
const KEYWORD_BEFORE_BRACKET: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["map", new Set(["map_type"])],
  ["struct", new Set(["struct_type"])],
  ["interface", new Set(["interface_type"])],
  ["func", new Set(["function_type", "func_literal"])],
])

const STATEMENT_LISTS: ReadonlySet<string> = new Set(["statement_list", "source_file"])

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
    if (node.type === "rune_literal") {
      writer.push(operandToken(writtenText(node.text, shortOrLongEscape, false)))
      return
    }
    if (node.type === "iota" && span.iota !== null) {
      writer.push(operandToken(String(span.iota)))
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
  if (span.unnamed && PARAMETERS.has(node.type)) {
    const names = declaredNames(node)
    const written = node.children.filter(
      (child): child is Node =>
        child !== null && child.type !== "," && !names.some((name) => name.id === child.id),
    )
    for (let index = 0; index < Math.max(names.length, 1); index += 1) {
      if (index > 0) writer.push(COMMA)
      for (const child of written) yield write(child, node.type, span, writer)
    }
    return
  }
  const result = span.unnamed && node.type === "parameter_list" ? soleResultOf(node) : null
  if (result !== null) {
    yield write(result, parent, span, writer)
    return
  }
  const statements = STATEMENT_LISTS.has(node.type)
  let wroteStatement = false
  for (const child of node.children) {
    if (child === null) continue
    if (statements && child.isNamed && !isComment(child)) {
      if (wroteStatement) writer.push(SEMICOLON)
      wroteStatement = true
    }
    yield write(child, node.type, span, writer)
  }
}

const PARAMETERS: ReadonlySet<string> = new Set([
  "parameter_declaration",
  "variadic_parameter_declaration",
])

const COMMA: Token = { text: ",", hugsPrevious: true, hugsNext: false, endsOperand: false }

/** The one result a function's result list holds, which is written alone where it has no name. */
function soleResultOf(list: Node): Node | null {
  if (list.parent?.childForFieldName("result")?.id !== list.id) return null
  const [only, ...more] = writtenChildren(list)
  return only !== undefined && more.length === 0 && declaredNames(only).length < 2 ? only : null
}

export const NUMBER_TYPES: ReadonlySet<string> = new Set([
  "int_literal",
  "float_literal",
  "imaginary_literal",
])

const SEMICOLON: Token = { text: ";", hugsPrevious: true, hugsNext: false, endsOperand: false }

function writeLeaf(node: Node, parent: string, writer: TokenWriter): void {
  const text = node.text
  if (text.length === 0 || text === "\n") return
  const literalBrace = parent === "literal_value" && (text === "{" || text === "}")
  // `xs...` spreads a slice into a call; `...T` declares a variadic parameter; `[...]T` sizes an array.
  const spread = text === "..." && parent === "argument_list"
  const sliceColon = text === ":" && parent === "slice_expression"
  // `<-chan T` receives and `chan<- T` sends: the arrow is written against `chan` either way.
  const channelArrow = text === "<-" && parent === "channel_type"
  const sendOnly = channelArrow && node.previousSibling?.type === "chan"
  writer.push({
    text,
    hugsPrevious:
      CLOSERS.has(text) ||
      literalBrace ||
      spread ||
      sendOnly ||
      (text === "}" && node.previousSibling?.type === "{"),
    hugsNext:
      OPENERS.has(text) ||
      (text === "{" && literalBrace) ||
      (text === "]" && TYPE_BRACKET_PARENTS.has(parent)) ||
      (text === "..." && !spread) ||
      (PREFIX_PARENTS.has(parent) && !node.isNamed) ||
      (text === "*" && parent === "field_declaration") ||
      (channelArrow && !sendOnly) ||
      (!node.isNamed && KEYWORD_BEFORE_BRACKET.get(text)?.has(parent) === true) ||
      sliceColon,
    // A parameter list is never called: `(a int) (int, error)` keeps the space before its results.
    endsOperand: node.isNamed || (OPERAND_END_TYPES.has(text) && parent !== "parameter_list"),
  })
}

// The slots where the grammar takes any expression, so parentheses group nothing there.
const OPEN_SLOTS: ReadonlySet<string> = new Set([
  "argument_list",
  "expression_list",
  "expression_statement",
  "if_statement",
  "for_clause",
  "for_statement",
  "range_clause",
  "literal_element",
  "send_statement",
  "expression_switch_statement",
  "parenthesized_expression",
  "go_statement",
  "defer_statement",
  "inc_statement",
  "dec_statement",
])

/** What a pair of parentheses holds, where they group nothing; null where they do. */
export function redundantlyParenthesized(node: Node): Node | null {
  const parent = node.parent
  if (parent === null || node.hasError) return null
  const held = writtenChildren(node)
  const [inner] = held
  if (held.length !== 1 || inner === undefined) return null
  // `(T{})` in an `if`'s condition or a `for`'s header is what keeps the brace off the block.
  if (inner.type === "composite_literal") return null
  if (OPEN_SLOTS.has(parent.type)) return inner
  // An index or a slice's bound takes any expression; what is indexed is an operand.
  if (INDEXING.has(parent.type) && parent.childForFieldName("operand")?.id !== node.id) return inner
  return groupsNothing(node, inner, parent) ? inner : null
}

const INDEXING: ReadonlySet<string> = new Set(["index_expression", "slice_expression"])

const PRIMARY = 7

const BINARY_PRECEDENCE: Readonly<Record<string, number>> = {
  "||": 1,
  "&&": 2,
  "==": 3,
  "!=": 3,
  "<": 3,
  "<=": 3,
  ">": 3,
  ">=": 3,
  "+": 4,
  "-": 4,
  "|": 4,
  "^": 4,
  "*": 5,
  "/": 5,
  "%": 5,
  "<<": 5,
  ">>": 5,
  "&": 5,
  "&^": 5,
}

const PRIMARY_TYPES: ReadonlySet<string> = new Set([
  "identifier",
  "field_identifier",
  "selector_expression",
  "index_expression",
  "slice_expression",
  "call_expression",
  "type_assertion_expression",
  "type_conversion_expression",
  "int_literal",
  "float_literal",
  "imaginary_literal",
  "rune_literal",
  "interpreted_string_literal",
  "raw_string_literal",
  "true",
  "false",
  "nil",
  "iota",
  "parenthesized_expression",
])

// How tightly an expression binds, as Go's grammar orders its operators; null for one whose
// parentheses are never dropped.
function precedenceOf(node: Node): number | null {
  switch (node.type) {
    case "binary_expression":
      return BINARY_PRECEDENCE[node.childForFieldName("operator")?.type ?? ""] ?? null
    case "unary_expression":
      return 6
    default:
      return PRIMARY_TYPES.has(node.type) ? PRIMARY : null
  }
}

// An operand's parentheses group nothing when what they hold binds tighter than the operator, or
// as tightly on its left, since every binary operator of Go associates to the left.
function groupsNothing(operand: Node, inner: Node, operator: Node): boolean {
  const outer = precedenceOf(operator)
  const held = precedenceOf(inner)
  if (outer === null || outer === PRIMARY || held === null) return false
  if (held > outer) return true
  if (held < outer || operator.type !== "binary_expression") return false
  return operator.childForFieldName("left")?.id === operand.id
}
