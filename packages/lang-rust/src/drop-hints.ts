import { writtenChildren } from "@aburi/tree-sitter-support"
import type { DropHint, ExtractionContext, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { statementsOf } from "./ast"

/** What Cargo builds into `target/`, which no crate's sources hold. */
export const RUST_FILE_DROP_PATTERNS: readonly string[] = ["**/target/**"]

export function classifySymbolDropHint(
  symbol: SymbolCandidate<Node>,
  _ctx: ExtractionContext,
): DropHint | null {
  switch (symbol.kind) {
    case "class":
      return holdsFields(symbol.fullNode) ? { reason: "pure DTO", category: "B" } : null
    case "function":
    case "method":
      return isEmptyBlock(symbol) ? { reason: "empty body", category: "B" } : null
    default:
      return null
  }
}

// A struct runs no code: its methods are Symbols of their own. One of fields is a data model; a
// unit struct only holds methods and the traits it implements.
function holdsFields(item: Node): boolean {
  const body = item.childForFieldName("body")
  return body !== null && writtenChildren(body).some((child) => child.type !== "attribute_item")
}

function isEmptyBlock(symbol: SymbolCandidate<Node>): boolean {
  const declarations = [symbol, ...(symbol.mergedDeclarations ?? [])]
  return declarations.every(
    ({ bodyNode }) => bodyNode !== null && statementsOf(bodyNode).length === 0,
  )
}
