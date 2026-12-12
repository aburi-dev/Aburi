import type { SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { isComment } from "./ast"
import { NUMBER_TYPES, redundantlyParenthesized } from "./canonical-text"
import { canonicalNumber, isStringLiteral, stringValueOf } from "./strings"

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

// A function is described by its body and the lists its names are written in, its parameters and
// its receiver; their types, its results and its type parameters are on the api axis too.
function describedNodes(fullNode: Node, bodyNode: Node | null): Node[] {
  if (bodyNode === null || bodyNode.parent?.id !== fullNode.id) return [fullNode]
  const heads = ["parameters", "receiver"].flatMap(
    (field) => fullNode.childForFieldName(field) ?? [],
  )
  return [bodyNode, ...heads]
}

/** The node as an S-expression: node kinds, the tokens that are not layout, and leaf text. */
export function serialize(node: Node): string {
  if (isComment(node) || node.isMissing) return ""
  if (node.type === "parenthesized_expression") {
    const held = redundantlyParenthesized(node)
    if (held !== null) return serialize(held)
  }
  // An interpreted and a raw string of one value are one string, as a rule reads them.
  if (isStringLiteral(node)) return `(string ${JSON.stringify(stringValueOf(node) ?? node.text)})`
  if (NUMBER_TYPES.has(node.type)) {
    return `(${node.type} ${JSON.stringify(canonicalNumber(node.text))})`
  }
  if (node.type === "ERROR" && node.childCount === 0) return unlexedPieces(node.text)
  const children: string[] = []
  for (const child of node.children) {
    if (child === null) continue
    if (child.isNamed) {
      const rendered = serialize(child)
      if (rendered.length > 0) children.push(rendered)
    } else if (keepsToken(node, child)) {
      children.push(JSON.stringify(child.type))
    }
  }
  // An ERROR whose children are all left out would leave a bare level: a stray `)` read as an edit.
  if (node.type === "ERROR" && children.length === 0) return ""
  const leaf = node.childCount === 0 ? node.text : null
  if (leaf !== null && node.isNamed) return `(${node.type} ${JSON.stringify(leaf)})`
  return children.length === 0 ? `(${node.type})` : `(${node.type} ${children.join(" ")})`
}

// Brackets, commas, semicolons and line ends are written where the structure already says what
// they do. A slice's colon is not: it alone tells `a[1:]` from `a[:1]`.
function keepsToken(parent: Node, token: Node): boolean {
  if (token.type === ":") return parent.type === "slice_expression"
  return !FORMATTING_TOKENS.has(token.type)
}

const FORMATTING_TOKENS: ReadonlySet<string> = new Set([
  ";",
  ",",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  "\n",
])

// Recovery merges the characters it cannot lex into one leaf, across whitespace and line breaks.
function unlexedPieces(text: string): string {
  return text
    .split(/\s+/)
    .filter((piece) => piece.length > 0)
    .map((piece) => `(ERROR ${JSON.stringify(piece)})`)
    .join(" ")
}
