import { normalizeRuleText, RULE_TEXT_LIMIT } from "@aburi/core"
import { throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import type { Rule } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { canonicalText } from "./canonical-text"

export function makeRule(
  type: Rule["type"],
  node: Node,
  overrides: Partial<Pick<Rule, "condition" | "what" | "expr" | "loopKind">> = {},
): Rule {
  return {
    type,
    line: node.startPosition.row + 1,
    condition: overrides.condition ?? null,
    what: overrides.what ?? null,
    expr: overrides.expr ?? null,
    loopKind: overrides.loopKind ?? null,
  }
}

export function ruleText(
  node: Node,
  from: number = node.startIndex,
  to: number = node.endIndex,
): string {
  return normalizeRuleText(canonicalText(node, from, to, RULE_TEXT_READ))
}

// The text is cut at the limit, so the tokens past it are left unread: a code point spans at most
// two UTF-16 units, and the last token read may be a separator the next one would drop.
const RULE_TEXT_READ = 2 * (RULE_TEXT_LIMIT + 2)

/** A condition as its rule reads it, the parentheses around the whole of it left out. */
export function conditionText(condition: Node): string {
  return ruleText(throughParentheses(condition))
}

/**
 * A value a function gives back that says nothing a reader needs: a name, a path, a literal, a
 * field of one, a reference to one, a tuple of them, as `(user, None)` is, or one of them in the
 * prelude's `Some`, `Ok` or `Err`, as `Ok(user)` is.
 */
const WRAPPING_VARIANTS: ReadonlySet<string> = new Set(["Some", "Ok", "Err"])

export function isTrivialExpr(written: Node): boolean {
  const node = throughParentheses(written)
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
      return true
    case "tuple_expression":
      return writtenChildren(node).every(isTrivialExpr)
    case "call_expression": {
      const callee = node.childForFieldName("function")
      const args = node.childForFieldName("arguments")
      return (
        callee?.type === "identifier" &&
        WRAPPING_VARIANTS.has(callee.text) &&
        args !== null &&
        writtenChildren(args).every(isTrivialExpr)
      )
    }
    case "field_expression": {
      const value = node.childForFieldName("value")
      return value !== null && isTrivialExpr(value)
    }
    case "reference_expression":
    case "unary_expression": {
      const operand = writtenChildren(node).filter((child) => child.type !== "mutable_specifier")
      const [only] = operand
      return operand.length === 1 && only !== undefined && isTrivialExpr(only)
    }
    default:
      return false
  }
}
