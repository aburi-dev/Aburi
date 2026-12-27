import { statementsOf } from "@aburi/rust-support"
import { writtenChildren } from "@aburi/tree-sitter-support"
import type { DropHint, ExtractionContext, MergedDeclaration, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"

export function classifySymbolDropHint(
  symbol: SymbolCandidate<Node>,
  _ctx: ExtractionContext,
): DropHint | null {
  switch (symbol.kind) {
    case "class":
      return declarationsOf(symbol).every(({ fullNode }) => holdsFields(fullNode))
        ? { reason: "pure DTO", category: "B" }
        : null
    case "function":
    case "method":
      return isEmptyBlock(symbol) ? { reason: "empty body", category: "B" } : null
    default:
      return null
  }
}

// A struct runs no code: its methods are Symbols of their own. One of fields is a data model; a
// unit struct only holds methods and the traits it implements.
export function holdsFields(item: Node): boolean {
  const body = item.childForFieldName("body")
  return body !== null && writtenChildren(body).some((child) => child.type !== "attribute_item")
}

function isEmptyBlock(symbol: SymbolCandidate<Node>): boolean {
  return declarationsOf(symbol).every(
    ({ bodyNode }) => bodyNode !== null && statementsOf(bodyNode).length === 0,
  )
}

function declarationsOf(symbol: SymbolCandidate<Node>): readonly MergedDeclaration<Node>[] {
  return [symbol, ...(symbol.mergedDeclarations ?? [])]
}
