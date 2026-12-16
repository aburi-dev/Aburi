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

/** `iota`, where given, is the index of the constant the text is the value of. */
export function ruleText(
  node: Node,
  from: number = node.startIndex,
  to: number = node.endIndex,
  iota: number | null = null,
): string {
  return normalizeRuleText(canonicalText(node, from, to, RULE_TEXT_READ, iota))
}

// The text is cut at the limit, so the tokens past it are left unread: a code point spans at most
// two UTF-16 units, and the last token read may be a separator the next one would drop.
const RULE_TEXT_READ = 2 * (RULE_TEXT_LIMIT + 2)

/** A condition as its rule reads it, the parentheses around the whole of it left out. */
export function conditionText(condition: Node): string {
  return ruleText(throughParentheses(condition))
}

/**
 * A value a `return` gives back that says nothing a reader needs: a name, `iota`, a literal, a
 * member or an element of one, a unary operator other than a receive on one (`-n`, `&v`), or a
 * list of them, as `return user, nil` is.
 */
export function isTrivialExpr(written: Node): boolean {
  const node = throughParentheses(written)
  switch (node.type) {
    case "identifier":
    case "int_literal":
    case "float_literal":
    case "imaginary_literal":
    case "rune_literal":
    case "interpreted_string_literal":
    case "raw_string_literal":
    case "true":
    case "false":
    case "nil":
    case "iota":
      return true
    case "expression_list":
      return writtenChildren(node).every(isTrivialExpr)
    case "selector_expression": {
      const operand = node.childForFieldName("operand")
      return operand !== null && isTrivialExpr(operand)
    }
    case "index_expression": {
      const operand = node.childForFieldName("operand")
      const index = node.childForFieldName("index")
      return operand !== null && index !== null && isTrivialExpr(operand) && isTrivialExpr(index)
    }
    case "unary_expression": {
      const operand = node.childForFieldName("operand")
      const operator = node.childForFieldName("operator")?.type
      return operand !== null && operator !== "<-" && isTrivialExpr(operand)
    }
    default:
      return false
  }
}
