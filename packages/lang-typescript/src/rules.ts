import { normalizeRuleText, RULE_TEXT_LIMIT } from "@aburi/core"
import { Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Rule } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { type ThrownValue, throughParentheses } from "./ast-helpers"
import { wrappedExpression } from "./callee"
import { canonicalText, canonicalTextWithout } from "./canonical-text"
import { callOf } from "./typed-tag"

export const LOOP_KINDS: ReadonlyMap<string, NonNullable<Rule["loopKind"]>> = new Map([
  ["for_statement", "for"],
  ["for_in_statement", "for"],
  ["while_statement", "while"],
  ["do_statement", "do"],
])

export function ruleText(
  node: Node,
  from: number = node.startIndex,
  to: number = node.endIndex,
): string {
  return normalizeRuleText(canonicalText(node, from, to, RULE_TEXT_READ))
}

/** The text of `node`, with `…` in place of each node in it that `isLeftOut`. */
export function ruleTextWithout(node: Node, isLeftOut: (node: Node) => boolean): string {
  return normalizeRuleText(canonicalTextWithout(node, isLeftOut, RULE_TEXT_READ))
}

/** `ruleTextWithout`, asking `isLeftOut` of all that `node` holds, the text past the cut too. */
export function ruleTextWithoutAny(node: Node, isLeftOut: (node: Node) => boolean): string {
  return normalizeRuleText(canonicalTextWithout(node, isLeftOut))
}

export function isCut(ruleText: string): boolean {
  return Array.from(ruleText).length > RULE_TEXT_LIMIT
}

/** What a `throw` throws: the value, or the class and what it is made with. */
export function thrownText({ node, madeWith }: ThrownValue): string {
  if (madeWith === null || writtenChildren(madeWith).length === 0) return ruleText(node)
  return normalizeRuleText(`${ruleText(node)}${ruleText(madeWith)}`)
}

// The text is cut at the limit, so the tokens past it are left unread: a code point spans at most
// two UTF-16 units, and the last token read may be a separator the next one would drop.
const RULE_TEXT_READ = 2 * (RULE_TEXT_LIMIT + 2)

export function conditionText(condition: Node): string {
  const open = condition.child(0)
  const close = condition.child(condition.childCount - 1)
  if (
    condition.type !== "parenthesized_expression" ||
    open?.type !== "(" ||
    close?.type !== ")" ||
    open.equals(close)
  ) {
    return ruleText(condition)
  }
  return ruleText(condition, open.endIndex, close.startIndex)
}

/** Whether a `return` rule states `value`: a call is read as a call, and a bare name says nothing. */
export function statesReturn(value: Node): boolean {
  return !isCall(value) && !isTrivialExpr(value)
}

export function isCall(value: Node): boolean {
  return value.type === "new_expression" || callOf(value) !== null
}

/** Whether `body` is the expression an arrow gives back, `(v) => v > 0`, and no block. */
export function isConciseBody(body: Node): boolean {
  return body.parent?.type === "arrow_function" && body.type !== "statement_block"
}

export function isTrivialExpr(node: Node): boolean {
  const unread = new Unread([node])
  for (const part of unread) {
    const read = partsOfTrivial(part)
    if (read === null) return false
    unread.add(read)
  }
  return true
}

/** What must be trivial for `node` to be, or null where nothing makes it so. */
function partsOfTrivial(node: Node): Node[] | null {
  switch (node.type) {
    case "number":
    case "string":
    case "true":
    case "false":
    case "null":
    case "undefined":
    case "identifier":
    case "this":
    case "super":
      return []
    case "member_expression": {
      const object = node.childForFieldName("object")
      return object === null ? null : [object]
    }
    case "subscript_expression": {
      const object = node.childForFieldName("object")
      const index = node.childForFieldName("index")
      return object === null || index === null ? null : [object, withoutTypeWrappers(index)]
    }
    case "unary_expression":
    case "update_expression": {
      const argument = node.childForFieldName("argument") ?? node.namedChild(0)
      return argument === null ? null : [argument]
    }
    case "parenthesized_expression": {
      const inner = throughParentheses(node)
      return inner === node ? null : [inner]
    }
    default:
      return null
  }
}

const TYPE_WRAPPER_TYPES: ReadonlySet<string> = new Set([
  "non_null_expression",
  "as_expression",
  "satisfies_expression",
  "type_assertion",
])

function withoutTypeWrappers(index: Node): Node {
  let cursor = index
  while (TYPE_WRAPPER_TYPES.has(cursor.type) || cursor.type === "parenthesized_expression") {
    const inner = wrappedExpression(cursor)
    if (inner === null) return cursor
    cursor = inner
  }
  return cursor
}
