import type { SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { isComment, isDocstring } from "./ast"
import { isUnbracketedTarget, redundantlyParenthesized } from "./canonical-text"
import { canonicalNumber, stringPiecesOf } from "./strings"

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

// A definition is described by its body and what the api axis does not read of its head: the
// parameter list a function's names and defaults are written in, and a class's type parameters
// and the bases it extends, as a class has no signature. A function's decorators, return type and
// type parameters are on the api axis.
function describedNodes(fullNode: Node, bodyNode: Node | null): Node[] {
  if (bodyNode === null || bodyNode.parent?.id !== fullNode.id) return [fullNode]
  if (fullNode.type !== "class_definition") {
    const parameters = fullNode.childForFieldName("parameters")
    return parameters === null ? [bodyNode] : [bodyNode, parameters]
  }
  const head = [
    fullNode.childForFieldName("type_parameters"),
    fullNode.childForFieldName("superclasses"),
  ]
  // `class A():` is `class A:`.
  const written = head.filter((node): node is Node => node !== null && node.namedChildCount > 0)
  return [bodyNode, ...written]
}

/** The node as an S-expression: node kinds, the tokens that are not layout, and leaf text. */
export function serialize(node: Node): string {
  if (isComment(node) || node.type === "line_continuation" || node.isMissing) return ""
  // Documentation, as a comment is; what a docstring says a function raises is on the api axis.
  if (isDocstring(node)) return ""
  if (node.type === "parenthesized_expression") {
    const held = redundantlyParenthesized(node)
    if (held !== null) return serialize(held)
  }
  if (node.type === "string") return stringLeaf(node)
  if (node.type === "format_specifier") return formatSpecifierLeaf(node)
  if (node.type === "integer" || node.type === "float") {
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
  const leaf = node.childCount === 0 && LEAF_TEXT_TYPES.has(node.type) ? node.text : null
  if (leaf !== null) return `(${node.type} ${JSON.stringify(leaf)})`
  // `for (k, v) in z:` is `for k, v in z:`.
  const type = isUnbracketedTarget(node) ? "pattern_list" : node.type
  return children.length === 0 ? `(${type})` : `(${type} ${children.join(" ")})`
}

// Brackets, commas, semicolons and the colon that opens a block are written where the structure
// already says what they do. A slice's colon is not: it alone tells `a[1:]` from `a[:1]`. Nor is
// the comma after a subscript's one index, which makes the index a tuple: `a[1,]` is `a[(1,)]`.
function keepsToken(parent: Node, token: Node): boolean {
  if (token.type === ":") return parent.type === "slice"
  if (token.type === ",") {
    return parent.type === "subscript" && parent.childrenForFieldName("subscript").length === 1
  }
  return !FORMATTING_TOKENS.has(token.type)
}

const FORMATTING_TOKENS: ReadonlySet<string> = new Set([";", ",", "(", ")", "[", "]", "{", "}"])

const LEAF_TEXT_TYPES: ReadonlySet<string> = new Set([
  "identifier",
  "true",
  "false",
  "none",
  "ellipsis",
  "type_conversion",
  "keyword_identifier",
])

// A string is read by its value, as a rule's strings are, so the quotes a formatter picks and the
// escapes they take read alike. Its prefix stays: `b"x"` is bytes, `f"x"` formats.
function stringLeaf(node: Node): string {
  const read = stringPiecesOf(node)
  if (read === null) return `(string ${JSON.stringify(node.text)})`
  const parts = [
    ...(read.kind.length === 0 ? [] : [JSON.stringify(read.kind)]),
    ...read.pieces.map((piece) =>
      typeof piece === "string" ? `(string_content ${JSON.stringify(piece)})` : serialize(piece),
    ),
  ]
  return parts.length === 0 ? "(string)" : `(string ${parts.join(" ")})`
}

// What follows a substitution's `:` is text the grammar leaves unparsed, but for a substitution in
// it: `{x:{width}.2f}`.
function formatSpecifierLeaf(node: Node): string {
  const parts: string[] = []
  let at = node.startIndex
  const text = (to: number): void => {
    const written = node.text.slice(at - node.startIndex, to - node.startIndex)
    if (written.length > 0) parts.push(JSON.stringify(written))
  }
  for (const child of node.children) {
    if (child === null) continue
    text(child.startIndex)
    if (child.isNamed) parts.push(serialize(child))
    at = child.endIndex
  }
  text(node.endIndex)
  return parts.length === 0 ? "(format_specifier)" : `(format_specifier ${parts.join(" ")})`
}

// Recovery merges the characters it cannot lex into one leaf, across whitespace and line breaks.
function unlexedPieces(text: string): string {
  return text
    .split(/\s+/)
    .filter((piece) => piece.length > 0)
    .map((piece) => `(ERROR ${JSON.stringify(piece)})`)
    .join(" ")
}
