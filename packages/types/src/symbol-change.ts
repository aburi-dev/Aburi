import type { LogicRename, SymbolChange, SymbolDelta } from "./generated/diff"
import type { Symbol as IRSymbol } from "./generated/ir"

/**
 * The head's Symbol for a pair. The report files an entry under it and the gate judges the entry
 * by it, so the two agree only while both read it here.
 */
export function representativeSymbol(change: SymbolChange): IRSymbol {
  return "symbol" in change ? change.symbol : change.after
}

/**
 * The Symbol the head holds for a change; null for one it does not hold: removed, or unknown
 * because the head's scan skipped its file.
 */
export function headSymbolOf(change: SymbolChange): IRSymbol | null {
  switch (change.status) {
    case "removed":
      return null
    case "unknown":
      return change.absentFrom === "head" ? null : change.symbol
    case "added":
      return change.symbol
    case "changed":
    case "moved":
    case "moved+changed":
    case "dropped-toggled":
      return change.after
  }
}

export type SymbolChangeStatus = SymbolChange["status"]

// A Record, so that a status the schema adds and this list lacks is a compile error.
const STATUS_ORDER: Record<SymbolChangeStatus, null> = {
  added: null,
  removed: null,
  changed: null,
  moved: null,
  "moved+changed": null,
  "dropped-toggled": null,
  unknown: null,
}

/** Every `SymbolChange` status, in the order reports name them. */
export const SYMBOL_CHANGE_STATUSES: readonly SymbolChangeStatus[] = Object.freeze(
  Object.keys(STATUS_ORDER) as SymbolChangeStatus[],
)

export function isSymbolChangeStatus(value: unknown): value is SymbolChangeStatus {
  return typeof value === "string" && Object.hasOwn(STATUS_ORDER, value)
}

/** A delta whose logic change the renames it names alone account for. */
export type RenamedLogicDelta = SymbolDelta & {
  readonly logicRenames: readonly [LogicRename, ...LogicRename[]]
}

/**
 * Whether callers the diff cannot see must follow the change: it moved the API, or the endpoints a
 * request reaches the Symbol by. The report files the two together and `--fail-on api-changed`
 * counts both.
 */
export function changesApiOrRoutes(
  delta: Pick<SymbolDelta, "apiChanged" | "routesChanged">,
): boolean {
  return delta.apiChanged || delta.routesChanged === true
}

/**
 * Whether renames alone account for the delta's logic change. The report files such a change apart
 * from the logic changes and `--fail-on logic-changed` leaves it out, so the two read it here.
 */
export function logicChangedOnlyByRenames(delta: SymbolDelta): delta is RenamedLogicDelta {
  return delta.logicChanged && delta.logicRenames !== undefined && delta.logicRenames.length > 0
}
