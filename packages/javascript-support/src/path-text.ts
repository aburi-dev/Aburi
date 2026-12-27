import {
  decodeEscapeSequence,
  decodeStringLiteral,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"

/** The text a name holds, or null for one the file does not say. */
export type TextNamed = (name: string) => string | null

/**
 * The path an expression spells, as the file writes it: one that starts from what the file does not
 * say is led by `unsaid` from its first whole segment on, and null where nothing whole is left.
 */
export function pathText(expression: SyntaxNode, named: TextNamed, unsaid: string): string | null {
  const pieces = textPieces(expression, named)
  const last = pieces.lastIndexOf(null)
  const said = pieces.slice(last + 1).join("")
  if (last < 0) return said
  // What follows an unsaid piece up to the next slash may be the end of a segment it begins.
  const from = said.indexOf("/")
  return from < 0 || from === said.length - 1 ? null : `${unsaid}${said.slice(from)}`
}

/** The texts a string is put together from, in order, and null for each the file does not say. */
export function textPieces(expression: SyntaxNode, named: TextNamed): (string | null)[] {
  const pieces: (string | null)[] = []
  const unread = [expression]
  for (let written = unread.pop(); written !== undefined; written = unread.pop()) {
    const node = unwrapValue(written)
    switch (node.type) {
      case "string":
        pieces.push(decodeStringLiteral(node).value)
        break
      case "template_string":
        unread.push(...writtenChildren(node).reverse())
        break
      case "string_fragment":
        pieces.push(node.text)
        break
      case "escape_sequence":
        pieces.push(decodeEscapeSequence(node.text))
        break
      case "template_substitution":
        unread.push(...writtenChildren(node))
        break
      case "binary_expression": {
        const left = node.childForFieldName("left")
        const right = node.childForFieldName("right")
        const isJoined = node.childForFieldName("operator")?.type === "+"
        if (isJoined && left !== null && right !== null) unread.push(right, left)
        else pieces.push(null)
        break
      }
      case "identifier":
      case "shorthand_property_identifier":
        pieces.push(named(node.text))
        break
      default:
        pieces.push(null)
    }
  }
  return pieces
}
