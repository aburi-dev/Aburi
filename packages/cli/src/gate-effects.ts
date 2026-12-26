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
 * The effects of `these` that `those` lack by id and by what their target asks of its client. A
 * repeated call counts by its number, unless a side only inherits the effect: how many calls lie
 * behind that one no document says.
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
  const lacking = these.filter((effect) => {
    const key = keyOf(effect)
    const count = left.get(key) ?? 0
    if (effect.propagated === true) return count === 0
    left.set(key, count - 1)
    return count <= 0
  })
  const clients = clientsInTransaction([...these, ...those])
  if (clients.size === 0) return lacking
  const spare = those.filter((effect) => {
    const key = keyOf(effect)
    const count = left.get(key) ?? 0
    left.set(key, count - 1)
    return count > 0
  })
  return lacking.filter((effect) => {
    const at = spare.findIndex((other) => isSameInTransaction(effect, other, clients))
    if (at === -1) return true
    spare.splice(at, 1)
    return false
  })
}

/**
 * A target's client is a name its code gives, so `prisma.order.create` renamed to
 * `db.order.create`, or made on a transaction's `tx`, asks what it did. One that names no model
 * beside the operation (`users.save`) is all it says, and is read whole.
 */
function keyOf({ id, target }: Effect): string {
  return JSON.stringify([id, ...target.split(".").slice(-2)])
}

/** The clients the effects open a transaction on: `db` of `db.transaction`. */
function clientsInTransaction(effects: readonly Effect[]): ReadonlySet<string> {
  return new Set(
    effects.flatMap(({ id, target }) => (id === "db.transaction" ? [clientOf(target)] : [])),
  )
}

/** Whether one is the other made on the client its transaction hands on: `tx.insert`. */
function isSameInTransaction(one: Effect, other: Effect, clients: ReadonlySet<string>): boolean {
  return (
    one.id === other.id &&
    one.target.split(".").at(-1) === other.target.split(".").at(-1) &&
    (clients.has(clientOf(one.target)) || clients.has(clientOf(other.target)))
  )
}

function clientOf(target: string): string {
  return target.split(".").slice(0, -1).join(".")
}
