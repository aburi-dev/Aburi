import {
  ABSTRACT_DECLARATION_DERIVED_BY,
  AMBIENT_DECLARATION_DERIVED_BY,
  type OpaqueAstNode,
  type SymbolCandidate,
} from "@aburi/types"

export function decideSymbolDrop(symbol: SymbolCandidate<OpaqueAstNode>): string | null {
  if (symbol.decorators.some((d) => d.boundary)) return null

  if (!isAlgebraicDataType(symbol)) {
    if (symbol.kind === "interface") return "interface (data model)"
    if (symbol.kind === "type") return "type alias"
  }

  if ((symbol.kind === "function" || symbol.kind === "method") && !hasAnyBody(symbol)) {
    return declaresWithoutBody(symbol) ? null : "empty body"
  }

  if (symbol.derivedBy.includes("re-export")) return "re-export"

  return null
}

// An ADT's variants are the constructors its values are built with, and its api fingerprint reads
// them, so dropped as a data model it would hash to the fixed fingerprint and hide a new variant.
function isAlgebraicDataType(symbol: SymbolCandidate<OpaqueAstNode>): boolean {
  return symbol.extKind?.startsWith(ADT_EXT_KIND_PREFIX) === true
}

const ADT_EXT_KIND_PREFIX = "fp:adt:"

function hasAnyBody(symbol: SymbolCandidate<OpaqueAstNode>): boolean {
  if (symbol.bodyNode !== null) return true
  const merged = symbol.mergedDeclarations ?? []
  return merged.some((declaration) => declaration.bodyNode !== null)
}

// Dropped, an abstract or `declare`d signature hashes to the fixed fingerprint, and an edit to
// the signature that is all it declares goes unreported.
function declaresWithoutBody(symbol: SymbolCandidate<OpaqueAstNode>): boolean {
  return symbol.derivedBy.some((token) => BODILESS_DECLARATIONS.has(token))
}

const BODILESS_DECLARATIONS: ReadonlySet<string> = new Set([
  ABSTRACT_DECLARATION_DERIVED_BY,
  AMBIENT_DECLARATION_DERIVED_BY,
])
