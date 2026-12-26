import type { ChangedSourceOf, SymbolChange } from "@aburi/types"
import { changeSummary } from "./change-summary"
import { deltaLines, NO_SOURCE } from "./delta"
import {
  type CalleeNotes,
  calleeNotesOf,
  type DiffLine,
  renderLine,
  symbolLines,
} from "./diff-block"
import { withOwnCalls } from "./own-calls"

/** What a diff did to one Symbol, as the report's entry for it says it. */
export interface SymbolChangeProjection {
  /** The few words the report comments a callee with: `new function with db.write`, `logic changed`. */
  readonly summary: string
  /** The entry's `diff` block, a line each, without the fence: empty when it has none. */
  readonly lines: readonly string[]
}

/**
 * Each change of `changes`, in its order, read against the others as the report reads it.
 * `changedSource` is what `projectDiff` takes: with the same one, the lines are the report's.
 */
export function projectSymbolChanges(
  changes: readonly SymbolChange[],
  changedSource: ChangedSourceOf = NO_SOURCE,
): readonly SymbolChangeProjection[] {
  const own = withOwnCalls(changes)
  const notes = calleeNotesOf(own, changedSource)
  return own.map((change) => projectSymbolChange(change, notes, changedSource))
}

/** One change, its callees' changes read from `notes`. */
export function projectSymbolChange(
  change: SymbolChange,
  notes: CalleeNotes,
  sourceOf: ChangedSourceOf = NO_SOURCE,
): SymbolChangeProjection {
  return {
    summary: changeSummary(change, sourceOf),
    lines: blockOf(change, notes, sourceOf).map(renderLine),
  }
}

function blockOf(change: SymbolChange, notes: CalleeNotes, sourceOf: ChangedSourceOf): DiffLine[] {
  switch (change.status) {
    case "added":
      return symbolLines(change.symbol, "+", notes)
    case "removed":
      return symbolLines(change.symbol, "-", notes)
    case "changed":
    case "moved+changed":
      return deltaLines(change, notes, sourceOf(change))
    case "moved":
    case "dropped-toggled":
    case "unknown":
      return []
  }
}
