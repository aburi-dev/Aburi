import { throughParentheses } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { lookupName, scopesOf } from "./scopes"
import { isStringLiteral, stringValueOf } from "./strings"
import { bindingOf } from "./value-types"

// A file that does not compile can write constants in a ring.
const CONSTANTS_FOLLOWED = 8

/**
 * The text an expression holds, a constant of the file's read as its value, and null for each piece
 * the file does not spell.
 */
export function textPieces(written: Node): readonly (string | null)[] {
  const pieces: (string | null)[] = []
  const unread = [{ node: written, followed: 0 }]
  for (let next = unread.pop(); next !== undefined; next = unread.pop()) {
    const { followed } = next
    const node = throughParentheses(next.node)
    const [left, right] = [node.childForFieldName("left"), node.childForFieldName("right")]
    if (isStringLiteral(node)) {
      pieces.push(stringValueOf(node))
    } else if (isConcatenation(node) && left !== null && right !== null) {
      unread.push({ node: right, followed }, { node: left, followed })
    } else {
      const value = followed < CONSTANTS_FOLLOWED ? constantOf(node) : null
      if (value === null) pieces.push(null)
      else unread.push({ node: value, followed: followed + 1 })
    }
  }
  return pieces
}

/** The text an expression holds whole, or null. */
export function wholeText(written: Node): string | null {
  const pieces = textPieces(written)
  return pieces.every((piece) => piece !== null) ? pieces.join("") : null
}

function isConcatenation(node: Node): boolean {
  return node.type === "binary_expression" && node.childForFieldName("operator")?.type === "+"
}

function constantOf(node: Node): Node | null {
  if (node.type !== "identifier") return null
  const binding = bindingOf(lookupName(scopesOf(node.tree), node, node.text), node.text)
  return binding?.kind === "const" ? binding.value : null
}
