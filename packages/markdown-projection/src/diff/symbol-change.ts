import type { ChangedSourceOf, SymbolChange } from "@aburi/types"
import { changeSummary } from "./change-summary"
import { deltaLines } from "./delta"
import {
  type CalleeNotes,
  calleeNotesOf,
  type DiffLine,
  renderLine,
  symbolLines,
} from "./diff-block"
import { NO_SOURCE } from "./entries"

/** What a diff did to one Symbol, as the report's entry for it says it. */
export interface SymbolChangeProjection {
  /** The few words the report comments a callee with: `new function with db.write`, `logic changed`. */
  readonly summary: string
  /** The entry's `diff` block, a line each, without the fence: empty when it has none. */
  readonly lines: readonly string[]
}

/** Each change of `changes`, in its order, read against the others as the report reads it. */
export function projectSymbolChanges(
  changes: readonly SymbolChange[],
): readonly SymbolChangeProjection[] {
  const notes = calleeNotesOf(changes)
  return changes.map((change) => projectSymbolChange(change, notes))
}

/** One change, its callees' changes read from `notes`. */
export function projectSymbolChange(
  change: SymbolChange,
  notes: CalleeNotes,
  sourceOf: ChangedSourceOf = NO_SOURCE,
): SymbolChangeProjection {
  return { summary: changeSummary(change), lines: blockOf(change, notes, sourceOf).map(renderLine) }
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
