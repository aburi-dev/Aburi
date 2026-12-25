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
  const { inBase, inHead } = idsBySide(callers)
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

/** Every edge but those the changes a filter leaves out make, and how many it takes out with them. */
export function filterDependencies(
  dependencies: DiffResult["dependencies"],
  leftOut: readonly SymbolChange[],
): { kept: DiffResult["dependencies"]; omitted: number } {
  const { kept, folded } = splitDependencies(dependencies, leftOut)
  const { unknown } = dependencies
  const omitted = folded.added.length + folded.removed.length
  if (unknown === undefined) return { kept, omitted }
  const { inBase, inHead } = idsBySide(leftOut)
  const keptUnknown = unknown.filter(
    ({ dependency, absentFrom }) => !(absentFrom === "head" ? inBase : inHead).has(dependency.from),
  )
  return {
    kept: { ...kept, unknown: keptUnknown },
    omitted: omitted + unknown.length - keptUnknown.length,
  }
}

/** One id can name a Symbol the base lost and another the head gained. */
function idsBySide(callers: readonly SymbolChange[]): {
  readonly inBase: ReadonlySet<DependencyEndpoint>
  readonly inHead: ReadonlySet<DependencyEndpoint>
} {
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
  return { inBase, inHead }
}
