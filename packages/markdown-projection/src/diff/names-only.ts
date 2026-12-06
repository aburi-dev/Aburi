import type {
  Symbol as IRSymbol,
  SymbolDroppedToggled,
  SymbolMoved,
  SymbolMovedChanged,
  SymbolRemoved,
  SymbolUnknown,
} from "@aburi/types"
import { inlineCode, type Revision, symbolTitle } from "../format"
import { movedFrom, unknownRevision } from "./entries"
import type { Locator } from "./locations"
import type { ChangedEntry } from "./partition"

export function indexSymbols(symbols: readonly IRSymbol[], locate: Locator): string[] {
  return symbols.map((symbol) => indexRow(symbol, "head", locate))
}

export function indexRemoved(items: readonly SymbolRemoved[], locate: Locator): string[] {
  return items.map((item) => {
    const survivor = item.duplicateOf ?? null
    const suffix = survivor === null ? "" : ` (duplicate of ${inlineCode(survivor)})`
    return indexRow(item.symbol, "base", locate, suffix)
  })
}

export function indexChanged(items: readonly ChangedEntry[], locate: Locator): string[] {
  return items.map((item) => indexRow(item.after, "head", locate, oldName(item, locate)))
}

export function indexConfidence(items: readonly ChangedEntry[], locate: Locator): string[] {
  return items.map((item) => confidenceRow(item, locate))
}

export function confidenceRow(item: ChangedEntry, locate: Locator): string {
  return indexRow(
    item.after,
    "head",
    locate,
    `${oldName(item, locate)} (was ${inlineCode(item.before.confidence)}, now ${inlineCode(item.after.confidence)})`,
  )
}

export function indexUnknown(items: readonly SymbolUnknown[], locate: Locator): string[] {
  return items.map((item) =>
    indexRow(
      item.symbol,
      unknownRevision(item),
      locate,
      ` (skipped at ${item.absentFrom}: ${item.reason})`,
    ),
  )
}

export function indexMoved(
  items: readonly (SymbolMoved | SymbolMovedChanged)[],
  locate: Locator,
): string[] {
  return items.map((item) => movedRow(item, locate))
}

export function movedRow(item: SymbolMoved | SymbolMovedChanged, locate: Locator): string {
  return indexRow(item.after, "head", locate, movedFrom(item, locate))
}

/** A row whose entry another section writes in full, and that section's name. */
export interface RowElsewhere {
  readonly row: string
  readonly section: string
}

/** The pairs another section writes in full are rows here, after the ones written in full. */
export function writtenElsewhere(rows: readonly RowElsewhere[]): string[] {
  if (rows.length === 0) return []
  return [
    "_Also moved, with the entry in the section named:_",
    "",
    ...rows.map(({ row, section }) => `${row} · ${section}`),
    "",
  ]
}

export function indexDroppedToggled(
  items: readonly SymbolDroppedToggled[],
  locate: Locator,
): string[] {
  return items.map((item) => indexRow(item.after, "head", locate, ` (${item.direction})`))
}

function indexRow(symbol: IRSymbol, revision: Revision, locate: Locator, suffix = ""): string {
  return `- ${symbolTitle(symbol)} — ${locate.place(symbol, revision)}${suffix}`
}

/** The size cap can omit Moved + Changed and keep this section, so the old name goes here too. */
function oldName(item: ChangedEntry, locate: Locator): string {
  return item.before.name === item.after.name ? "" : movedFrom(item, locate)
}
