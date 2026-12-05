import type { Call, Dependency, DiffResult } from "@aburi/types"
import { listedCallees } from "./delta"
import type { Buckets, ChangedEntry } from "./partition"

/** A Symbol id, and the ids its entry's call lines name. */
type CallsById = ReadonlyMap<string, ReadonlySet<string>>

export interface ListedCalls {
  /** The call edges no entry's call line names, which the Dependency changes section lists. */
  readonly unlisted: DiffResult["dependencies"]
  /** How many call edges an entry's call line names. */
  readonly listed: number
}

/**
 * The added and removed call edges whose caller's entry already writes the call: every call of an
 * Added or Removed Symbol, and the calls a changed entry's block gains or loses. A call edge that
 * comes or goes while its caller's code does not, because the callee changed, has no such line.
 */
export function splitListedCalls(
  dependencies: DiffResult["dependencies"],
  buckets: Pick<
    Buckets,
    "added" | "removed" | "apiChanged" | "logicOnly" | "confidenceOnly" | "movedChanged"
  >,
): ListedCalls {
  const gained = new Map<string, Set<string>>()
  const lost = new Map<string, Set<string>>()
  const note = (into: Map<string, Set<string>>, caller: string, callees: readonly string[]) => {
    const known = into.get(caller) ?? new Set<string>()
    for (const callee of callees) known.add(callee)
    into.set(caller, known)
  }
  for (const symbol of buckets.added) note(gained, symbol.id, resolvedCalls(symbol.calls))
  for (const { symbol } of buckets.removed) note(lost, symbol.id, resolvedCalls(symbol.calls))
  // A moved and changed Symbol is also in the section its delta puts it in.
  const changed = new Set<ChangedEntry>([
    ...buckets.apiChanged,
    ...buckets.logicOnly,
    ...buckets.confidenceOnly,
    ...buckets.movedChanged,
  ])
  for (const change of changed) {
    const callees = listedCallees(change)
    note(gained, change.after.id, callees.gained)
    note(lost, change.before.id, callees.lost)
  }
  const added = dependencies.added.filter((edge) => !namedBy(gained, edge))
  const removed = dependencies.removed.filter((edge) => !namedBy(lost, edge))
  return {
    unlisted: { ...dependencies, added, removed },
    listed:
      dependencies.added.length - added.length + (dependencies.removed.length - removed.length),
  }
}

function resolvedCalls(calls: readonly Call[]): string[] {
  return calls.flatMap(({ resolved }) => (resolved === null ? [] : [resolved]))
}

function namedBy(calls: CallsById, edge: Dependency): boolean {
  return edge.via === "call" && (calls.get(edge.from)?.has(edge.to) ?? false)
}
