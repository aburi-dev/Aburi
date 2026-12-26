import { type Effect, logicChangedOnlyByRenames, type SymbolChange } from "@aburi/types"

/** The effects a change gives its Symbol: all of an added one's, and what a pair's head has anew. */
export function effectsGained(change: SymbolChange): readonly Effect[] {
  if (change.status === "added") return change.symbol.effects
  return "before" in change ? beyond(change, change.after.effects, change.before.effects) : []
}

/** The effects a change takes from its Symbol, but for a removed duplicate, whose body survives. */
export function effectsLost(change: SymbolChange): readonly Effect[] {
  if (change.status === "removed") {
    return (change.duplicateOf ?? null) === null ? change.symbol.effects : []
  }
  return "before" in change ? beyond(change, change.before.effects, change.after.effects) : []
}

/**
 * The effects of `these` that `those` lack by id and target. A repeated call counts by its number,
 * unless a side only inherits the effect: how many calls lie behind that one no document says.
 */
function beyond(
  change: SymbolChange,
  these: readonly Effect[],
  those: readonly Effect[],
): readonly Effect[] {
  if ("delta" in change && logicChangedOnlyByRenames(change.delta)) return []
  const left = new Map<string, number>()
  for (const effect of those) {
    const key = keyOf(effect)
    left.set(key, effect.propagated === true ? Number.POSITIVE_INFINITY : (left.get(key) ?? 0) + 1)
  }
  return these.filter((effect) => {
    const key = keyOf(effect)
    const count = left.get(key) ?? 0
    if (effect.propagated === true) return count === 0
    left.set(key, count - 1)
    return count <= 0
  })
}

function keyOf({ id, target }: Effect): string {
  return JSON.stringify([id, target])
}
