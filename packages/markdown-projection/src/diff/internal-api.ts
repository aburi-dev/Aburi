import { isReachableByName, type SymbolChange, type SymbolId, type Visibility } from "@aburi/types"
import { type CallGraph, isHandler } from "./impact"
import type { ChangedEntry } from "./partition"

export type IsInternal = (entry: ChangedEntry) => boolean

/**
 * Whether neither revision's Symbol can be reached from outside its module, so that a change to its
 * API is one its own module alone has to follow. A framework calls a handler whatever its module
 * exports, and a module the scan reads no export of, as a CommonJS one is, says nothing about what
 * it keeps to itself.
 */
export function internalEntries(
  head: CallGraph | undefined,
  changes: readonly SymbolChange[],
): IsInternal {
  if (head === undefined) return () => false
  const inHead = new Map(head.symbols.map((symbol) => [symbol.id, symbol.visibility]))
  const inBase = baseVisibilities(inHead, changes)
  const exporting = new Set(
    head.symbols
      .filter((symbol) => isReachableByName(symbol, (id) => inHead.get(id)))
      .map((symbol) => symbol.source.file),
  )
  return ({ before, after }) =>
    exporting.has(after.source.file) &&
    !isHandler(before) &&
    !isHandler(after) &&
    !isReachableByName(before, (id) => inBase.get(id)) &&
    !isReachableByName(after, (id) => inHead.get(id))
}

/** The base's visibilities: the head's, but for the Symbols the diff says the base held otherwise. */
function baseVisibilities(
  inHead: ReadonlyMap<SymbolId, Visibility>,
  changes: readonly SymbolChange[],
): ReadonlyMap<SymbolId, Visibility> {
  const inBase = new Map(inHead)
  for (const change of changes) {
    if ("after" in change) inBase.delete(change.after.id)
    else if (change.status === "added") inBase.delete(change.symbol.id)
  }
  for (const change of changes) {
    if ("before" in change) inBase.set(change.before.id, change.before.visibility)
    else if (change.status === "removed") inBase.set(change.symbol.id, change.symbol.visibility)
  }
  return inBase
}
