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

/** A value a `return` gives back that says nothing a reader needs: a name, a literal, a member of one. */
export function isTrivialExpr(written: Node): boolean {
  const node = throughParentheses(written)
  switch (node.type) {
    case "identifier":
    case "integer":
    case "float":
    case "true":
    case "false":
    case "none":
    case "ellipsis":
      return true
    case "string":
      return !writtenChildren(node).some((child) => child.type === "interpolation")
    case "attribute": {
      const object = node.childForFieldName("object")
      return object !== null && isTrivialExpr(object)
    }
    case "subscript": {
      const value = node.childForFieldName("value")
      const index = node.childrenForFieldName("subscript")
      return value !== null && isTrivialExpr(value) && index.every(isTrivialExpr)
    }
    case "unary_operator": {
      const argument = node.childForFieldName("argument")
      return argument !== null && isTrivialExpr(argument)
    }
    default:
      return false
  }
}
