import { MERGED_KIND_DERIVED_BY_PREFIX, type SymbolKind } from "@aburi/types"

/** Whether a declaration of the Symbol, its lead or one folded into it, is of one of the kinds. */
export function declaresKind(
  { kind, derivedBy }: { readonly kind: SymbolKind; readonly derivedBy: readonly string[] },
  kinds: ReadonlySet<SymbolKind>,
): boolean {
  if (kinds.has(kind)) return true
  for (const merged of kinds) {
    if (derivedBy.includes(`${MERGED_KIND_DERIVED_BY_PREFIX}${merged}`)) return true
  }
  return false
}
