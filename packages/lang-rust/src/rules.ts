import { normalizeRuleText, RULE_TEXT_LIMIT } from "@aburi/core"
import {
  type ChainLink,
  elidedBrackets,
  elidedChains,
  throughParentheses,
  Unread,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { identifierName } from "./ast"
import { canonicalText } from "./canonical-text"
import { macroTokensOf } from "./tokens"

export function ruleText(
  node: Node,
  from: number = node.startIndex,
  to: number = node.endIndex,
): string {
  return normalizeRuleText(canonicalText(node, from, to, RULE_TEXT_READ))
}

// The text is cut at the limit, so the tokens past it are left unread: a code point spans at most
// two UTF-16 units, and the last token read may be a separator the next one would drop.
export const RULE_TEXT_READ: number = 2 * (RULE_TEXT_LIMIT + 2)

/** A condition as its rule reads it, the parentheses around the whole of it left out. */
export function conditionText(condition: Node): string {
  return ruleText(throughParentheses(condition))
}

/** What a `?` is written on, naming each call without what it is given: `repo.find(…).await?`. */
export const propagationText: (propagation: Node) => string = elidedChains(chainLinkOf, (node) =>
  ruleText(node),
)

function chainLinkOf(node: Node): ChainLink | null {
  const on = chainedOn(node)
  if (on === null) return null
  switch (node.type) {
    case "call_expression": {
      const args = node.childForFieldName("arguments")
      return {
        on,
        adds: elidedBrackets("(", ")", args !== null && writtenChildren(args).length > 0),
      }
    }
    case "macro_invocation": {
      const tokens = macroTokensOf(node)
      if (tokens === null) return null
      const { text, childCount } = tokens
      return { on, adds: `!${elidedBrackets(text.charAt(0), text.slice(-1), childCount > 2)}` }
    }
    default:
      return { on, adds: canonicalText(node, on.endIndex) }
  }
}

function chainedOn(node: Node): Node | null {
  switch (node.type) {
    case "call_expression":
    case "generic_function":
      return node.childForFieldName("function")
    case "field_expression":
      return node.childForFieldName("value")
    case "macro_invocation":
      return node.childForFieldName("macro")
    case "try_expression":
    case "await_expression":
    case "index_expression":
      return writtenChildren(node)[0] ?? null
    default:
      return null
  }
}

const WRAPPING_VARIANTS: ReadonlySet<string> = new Set(["Some", "Ok", "Err"])

/**
 * A value a function gives back that says nothing a reader needs: a name, a path, a literal, a
 * field of one, a reference to one, a tuple of them, as `(user, None)` is, or one of them in the
 * prelude's `Some`, `Ok` or `Err`, as `Ok(user)` is.
 */
export function isTrivialExpr(written: Node): boolean {
  const unread = new Unread([written])
  for (const at of unread) {
    const parts = partsOfTrivial(throughParentheses(at))
    if (parts === null) return false
    unread.add(parts)
  }
  return true
}

// What must be trivial for the node to be; null for a node that is not whatever it holds.
function partsOfTrivial(node: Node): readonly Node[] | null {
  switch (node.type) {
    case "identifier":
    case "self":
    case "scoped_identifier":
    case "integer_literal":
    case "float_literal":
    case "string_literal":
    case "raw_string_literal":
    case "char_literal":
    case "boolean_literal":
    case "unit_expression":
      return []
    case "tuple_expression":
      return writtenChildren(node)
    case "call_expression": {
      const callee = node.childForFieldName("function")
      const args = node.childForFieldName("arguments")
      const wraps = callee?.type === "identifier" && WRAPPING_VARIANTS.has(identifierName(callee))
      return wraps && args !== null ? writtenChildren(args) : null
    }
    case "field_expression": {
      const value = node.childForFieldName("value")
      return value === null ? null : [value]
    }
    case "reference_expression":
    case "unary_expression": {
      const operand = writtenChildren(node).filter((child) => child.type !== "mutable_specifier")
      return operand.length === 1 ? operand : null
    }
    default:
      return null
  }
}
