import type { Dependency, DependencyEndpoint, DiffResult, SymbolChange } from "@aburi/types"

export interface FoldedDependencies {
  readonly added: readonly Dependency[]
  readonly removed: readonly Dependency[]
}

/**
 * An edge carries no mark, but a call edge that comes or goes moves its caller's calls, so the
 * caller is one of the diff's changes, and the edge goes where that change goes.
 */
export function splitDependencies(
  dependencies: DiffResult["dependencies"],
  callers: readonly SymbolChange[],
): { kept: DiffResult["dependencies"]; folded: FoldedDependencies } {
  const inHead = new Set<DependencyEndpoint>()
  const inBase = new Set<DependencyEndpoint>()
  for (const change of callers) {
    if ("before" in change) {
      inBase.add(change.before.id)
      inHead.add(change.after.id)
    } else {
      if (change.status !== "added") inBase.add(change.symbol.id)
      if (change.status !== "removed") inHead.add(change.symbol.id)
    }
  }
  // One id can name a Symbol the base lost and another the head gained.
  const { added, removed } = dependencies
  return {
    kept: {
      ...dependencies,
      added: added.filter(({ from }) => !inHead.has(from)),
      removed: removed.filter(({ from }) => !inBase.has(from)),
    },
    folded: {
      added: added.filter(({ from }) => inHead.has(from)),
      removed: removed.filter(({ from }) => inBase.has(from)),
    },
  }
}
