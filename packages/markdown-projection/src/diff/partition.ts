import {
  type ChangedSourceOf,
  type Symbol as IRSymbol,
  logicChangedOnlyByRenames,
  type RenamedLogicDelta,
  type SymbolChange,
  type SymbolChanged,
  type SymbolDroppedToggled,
  type SymbolMoved,
  type SymbolMovedChanged,
  type SymbolRemoved,
  type SymbolUnknown,
} from "@aburi/types"
import { compareStrings } from "../format"
import { editsBeyondRenames, NO_SOURCE } from "./delta"

export type ChangedEntry = SymbolChanged | SymbolMovedChanged

export type RenamedOnlyEntry = ChangedEntry & { readonly delta: RenamedLogicDelta }

export type IsInternal = (entry: ChangedEntry) => boolean

/** For a report that lists every API change in one place. */
export const NO_INTERNAL_ENTRIES: IsInternal = () => false

export interface Buckets {
  /** A change to an API other code may reach, or to the endpoints a moved Symbol serves. */
  apiChanged: ChangedEntry[]
  /** A change to the logic, and to no API other code may reach. */
  logicOnly: ChangedEntry[]
  shapeOnly: ChangedEntry[]
  /** A change to an API only its own module can name, and to neither the members nor the logic beyond renames. */
  internalApi: ChangedEntry[]
  added: IRSymbol[]
  removed: SymbolRemoved[]
  movedChanged: SymbolMovedChanged[]
  moved: SymbolMoved[]
  droppedToggled: SymbolDroppedToggled[]
  confidenceOnly: ChangedEntry[]
  renamedOnly: RenamedOnlyEntry[]
  /**
   * A change to what no other bucket reads: a call, an argument, a local value. One whose logic
   * changed by renames alone is here when such an edit came besides.
   */
  otherCode: ChangedEntry[]
  unknown: SymbolUnknown[]
}

/** Every bucket comes back in Symbol id order, so a section's names-only rows match its entries. */
export function partition(
  changes: readonly SymbolChange[],
  isInternal: IsInternal,
  sourceOf: ChangedSourceOf = NO_SOURCE,
): Buckets {
  const out: Buckets = {
    apiChanged: [],
    logicOnly: [],
    shapeOnly: [],
    internalApi: [],
    added: [],
    removed: [],
    movedChanged: [],
    moved: [],
    droppedToggled: [],
    confidenceOnly: [],
    renamedOnly: [],
    otherCode: [],
    unknown: [],
  }
  for (const c of changes) {
    switch (c.status) {
      case "added":
        out.added.push(c.symbol)
        break
      case "removed":
        out.removed.push(c)
        break
      case "moved":
        out.moved.push(c)
        break
      case "moved+changed":
        out.movedChanged.push(c)
        putChanged(c, out, isInternal, sourceOf)
        break
      case "changed":
        putChanged(c, out, isInternal, sourceOf)
        break
      case "dropped-toggled":
        out.droppedToggled.push(c)
        break
      case "unknown":
        out.unknown.push(c)
        break
      default:
        return assertNeverChange(c)
    }
  }
  out.apiChanged.sort(byAfterId)
  out.logicOnly.sort(byAfterId)
  out.shapeOnly.sort(byAfterId)
  out.internalApi.sort(byAfterId)
  out.added.sort(byId)
  out.removed.sort((a, b) => byId(a.symbol, b.symbol))
  out.movedChanged.sort(byAfterId)
  out.moved.sort(byAfterId)
  out.droppedToggled.sort(byAfterId)
  out.confidenceOnly.sort(byAfterId)
  out.renamedOnly.sort(byAfterId)
  out.otherCode.sort(byAfterId)
  out.unknown.sort((a, b) => byId(a.symbol, b.symbol))
  return out
}

export function assertNeverChange(change: never): never {
  throw new Error(`Unhandled SymbolChange status: ${JSON.stringify(change)}`)
}

function putChanged(
  change: ChangedEntry,
  out: Buckets,
  isInternal: IsInternal,
  sourceOf: ChangedSourceOf,
): void {
  const { delta } = change
  if (delta.routesChanged === true || (delta.apiChanged && !isInternal(change))) {
    out.apiChanged.push(change)
  } else if (delta.logicChanged && !isRenamedOnly(change)) out.logicOnly.push(change)
  else if (delta.shapeChanged === true) out.shapeOnly.push(change)
  else if (delta.apiChanged) out.internalApi.push(change)
  else if (delta.confidenceChanged === true) out.confidenceOnly.push(change)
  else if (isRenamedOnly(change)) {
    if (editsBeyondRenames(change, sourceOf)) out.otherCode.push(change)
    else out.renamedOnly.push(change)
  } else if (delta.syntaxChanged) out.otherCode.push(change)
}

function isRenamedOnly(change: ChangedEntry): change is RenamedOnlyEntry {
  return logicChangedOnlyByRenames(change.delta)
}

function byId(a: IRSymbol, b: IRSymbol): number {
  return compareStrings(a.id, b.id)
}

function byAfterId(a: { after: IRSymbol }, b: { after: IRSymbol }): number {
  return byId(a.after, b.after)
}
