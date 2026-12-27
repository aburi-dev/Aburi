import { normalizeRuleText, RULE_TEXT_LIMIT } from "@aburi/core"
import { canonicalText } from "@aburi/python-support"
import { throughParentheses, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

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
    case "integer":
    case "float":
    case "true":
    case "false":
    case "none":
    case "ellipsis":
      return []
    case "string":
      return writtenChildren(node).some((child) => child.type === "interpolation") ? null : []
    case "attribute": {
      const object = node.childForFieldName("object")
      return object === null ? null : [object]
    }
    case "subscript": {
      const value = node.childForFieldName("value")
      return value === null ? null : [value, ...node.childrenForFieldName("subscript")]
    }
    case "unary_operator": {
      const argument = node.childForFieldName("argument")
      return argument === null ? null : [argument]
    }
    default:
      return null
  }
}
