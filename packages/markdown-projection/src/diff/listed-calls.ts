import type { Dependency, DiffResult } from "@aburi/types"
import { writtenCalls } from "./delta"
import type { Buckets, ChangedEntry } from "./partition"

/** Each caller's id, and the ids its entry's calls resolve to. */
type CallsById = ReadonlyMap<string, ReadonlySet<string>>

export interface ListedCalls {
  /** `dependencies` less the call edges an entry writes. */
  readonly unlisted: DiffResult["dependencies"]
  /** How many call edges an entry writes. */
  readonly listed: number
}

/**
 * An edge counts as written only when a call in its caller's entry names it: a call edge that comes
 * or goes while its caller's code does not, because the callee changed, has no line there.
 */
export function splitListedCalls(
  dependencies: DiffResult["dependencies"],
  buckets: Pick<
    Buckets,
    | "added"
    | "removed"
    | "apiChanged"
    | "logicOnly"
    | "internalApi"
    | "confidenceOnly"
    | "otherCode"
    | "movedChanged"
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
    ...buckets.internalApi,
    ...buckets.confidenceOnly,
    ...buckets.otherCode,
    ...buckets.movedChanged,
  ])
  for (const change of changed) {
    const calls = writtenCalls(change)
    note(gained, change.after.id, resolvedCalls(calls.gained))
    note(lost, change.before.id, resolvedCalls(calls.lost))
  }
  const added = dependencies.added.filter((edge) => !namedBy(gained, edge))
  const removed = dependencies.removed.filter((edge) => !namedBy(lost, edge))
  return {
    unlisted: { ...dependencies, added, removed },
    listed:
      dependencies.added.length - added.length + (dependencies.removed.length - removed.length),
  }
}

function resolvedCalls(calls: readonly { readonly resolved: string | null }[]): string[] {
  return calls.flatMap(({ resolved }) => (resolved === null ? [] : [resolved]))
}

function namedBy(calls: CallsById, edge: Dependency): boolean {
  return edge.via === "call" && (calls.get(edge.from)?.has(edge.to) ?? false)
}
