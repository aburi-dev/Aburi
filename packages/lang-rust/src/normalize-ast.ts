import {
  isComment,
  levelOf,
  type SyntaxReading,
  sExpression,
  throughRedundantParentheses,
  unlexedPieces,
} from "@aburi/tree-sitter-support"
import type { SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { redundantlyParenthesized } from "./canonical-text"
import { canonicalNumber, canonicalString, isStringLiteral, NUMBER_TYPES } from "./strings"

export function normalizeAst(symbol: SymbolCandidate<Node>): string {
  const parts: string[] = []
  const seen = new Set<number>()
  for (const declaration of [symbol, ...(symbol.mergedDeclarations ?? [])]) {
    for (const node of describedNodes(declaration.fullNode, declaration.bodyNode)) {
      if (seen.has(node.id)) continue
      seen.add(node.id)
      parts.push(serialize(node))
    }
  }
  return parts.filter((part) => part.length > 0).join(" ")
}

// A function is described by its body and its parameter list, types and all; its return type, its
// attributes and its type parameters are on the api axis.
function describedNodes(fullNode: Node, bodyNode: Node | null): Node[] {
  if (bodyNode === null || bodyNode.parent?.id !== fullNode.id) return [fullNode]
  const parameters = fullNode.childForFieldName("parameters")
  return parameters === null ? [bodyNode] : [bodyNode, parameters]
}

/** The node as an S-expression: node kinds, the tokens that are not layout, and leaf text. */
export function serialize(node: Node): string {
  return sExpression(node, readSyntax)
}

function readSyntax(written: Node): SyntaxReading {
  const node = throughRedundantParentheses(written, redundantlyParenthesized)
  if (isComment(node) || node.isMissing) return ""
  // A string written with escapes and one written raw are one string, as a rule reads them.
  if (isStringLiteral(node)) return `(string ${JSON.stringify(canonicalString(node, false))})`
  if (NUMBER_TYPES.has(node.type)) {
    return `(${node.type} ${JSON.stringify(canonicalNumber(node.text))})`
  }
  if (node.type === "ERROR" && node.childCount === 0) return unlexedPieces(node.text)
  if (node.childCount === 0 && node.isNamed) return `(${node.type} ${JSON.stringify(node.text)})`
  return levelOf(node, (token) => !FORMATTING_TOKENS.has(token.type))
}

// Brackets and commas are written where the structure already says what they do. A `;` is not:
// it alone tells a block that gives back its last expression from one that gives back `()`.
const FORMATTING_TOKENS: ReadonlySet<string> = new Set([",", "(", ")", "[", "]", "{", "}"])
