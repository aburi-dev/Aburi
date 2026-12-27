import { statementsOf } from "@aburi/go-support"
import { writtenChildren } from "@aburi/tree-sitter-support"
import type { DropHint, ExtractionContext, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"

/** Test data, vendored modules and the files and directories the go tool skips by name. */
export const GO_FILE_DROP_PATTERNS: readonly string[] = [
  "**/testdata/**",
  "**/vendor/**",
  "**/_*.go",
  "**/.*.go",
  "**/_*/**",
  "**/.*/**",
]

export function classifySymbolDropHint(
  symbol: SymbolCandidate<Node>,
  _ctx: ExtractionContext,
): DropHint | null {
  switch (symbol.kind) {
    case "class":
      return classifyType(symbol.fullNode)
    case "function":
    case "method":
      return isEmptyBlock(symbol) ? { reason: "empty body", category: "B" } : null
    default:
      return null
  }
}

// A type runs no code: its methods are Symbols of their own. A struct of fields is a data model,
// as is any other type a declaration defines; a struct of none only holds methods.
function classifyType(spec: Node): DropHint | null {
  const type = spec.childForFieldName("type")
  if (type?.type !== "struct_type") return { reason: "defined type", category: "B" }
  const list = writtenChildren(type).find((child) => child.type === "field_declaration_list")
  const fields = list === undefined ? [] : writtenChildren(list)
  return fields.length === 0 ? null : { reason: "pure DTO", category: "B" }
}

function isEmptyBlock(symbol: SymbolCandidate<Node>): boolean {
  const declarations = [symbol, ...(symbol.mergedDeclarations ?? [])]
  return declarations.every(
    ({ bodyNode }) => bodyNode !== null && statementsOf(bodyNode).length === 0,
  )
}
