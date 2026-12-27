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
import { isRecordedCall } from "./calls"
import { canonicalText } from "./canonical-text"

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
 * A call without what it is given, `s.mu.Unlock()` or `audit(…)`, and a function literal without its
 * body: `func(id string) {…}(…)`.
 */
export const calledText: (call: Node) => string = elidedChains(chainLinkOf, (node) => {
  const body = node.type === "func_literal" ? node.childForFieldName("body") : null
  if (body === null) return ruleText(node)
  const holds = writtenChildren(body).length > 0
  return `${ruleText(node, node.startIndex, body.startIndex)} ${elidedBrackets("{", "}", holds)}`
})

function chainLinkOf(node: Node): ChainLink | null {
  if (node.type === "call_expression") {
    const on = node.childForFieldName("function")
    const args = node.childForFieldName("arguments")
    if (on === null) return null
    return { on, adds: elidedBrackets("(", ")", args !== null && writtenChildren(args).length > 0) }
  }
  // The grammar reads a call of one argument with type arguments, `run[int](x)`, as a conversion.
  if (node.type === "type_conversion_expression" && isRecordedCall(node)) {
    const on = node.childForFieldName("type")
    return on === null ? null : { on, adds: elidedBrackets("(", ")", true) }
  }
  const on = CHAINED.has(node.type) ? node.childForFieldName("operand") : null
  return on === null ? null : { on, adds: canonicalText(node, on.endIndex) }
}

const CHAINED: ReadonlySet<string> = new Set([
  "selector_expression",
  "index_expression",
  "type_assertion_expression",
])

/**
 * A value a `return` gives back that says nothing a reader needs: a name, `iota`, a literal, a
 * member or an element of one, a unary operator other than a receive on one (`-n`, `&v`), or a
 * list of them, as `return user, nil` is.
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
      return []
    case "expression_list":
      return writtenChildren(node)
    case "selector_expression": {
      const operand = node.childForFieldName("operand")
      return operand === null ? null : [operand]
    }
    case "index_expression": {
      const operand = node.childForFieldName("operand")
      const index = node.childForFieldName("index")
      return operand === null || index === null ? null : [operand, index]
    }
    case "unary_expression": {
      const operand = node.childForFieldName("operand")
      const operator = node.childForFieldName("operator")?.type
      return operand === null || operator === "<-" ? null : [operand]
    }
    default:
      return null
  }
}
