import type { SymbolKind } from "@aburi/types"

const TYPE_KINDS: ReadonlySet<SymbolKind> = new Set<SymbolKind>(["interface", "type"])

/** Whether a declaration of the kind is a type alone, so no importer uses it as a value. */
export function namesTypeAlone(kind: SymbolKind): boolean {
  return TYPE_KINDS.has(kind)
}
