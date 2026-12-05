import type { ArrayDelta, Symbol as IRSymbol } from "@aburi/types"
import { counted, inlineCode, tableHeader, tableRow } from "../format"
import { fileLine } from "./entries"
import { entryPointsText, type Impact, type ImpactOf } from "./impact"
import type { Buckets, ChangedEntry } from "./partition"

/** One or two rows say nothing the headings of their entries do not. */
const OVERVIEW_MIN_ROWS = 3

interface OverviewRow {
  readonly mark: string
  readonly symbol: IRSymbol
  readonly rules: string
  readonly effects: string
  readonly calls: string
}

/**
 * One row per Symbol the diff changed, in the sections' order, so a reviewer sees where the change
 * is and how far it reaches before reading any entry. Added and removed Symbols have sections that
 * are lists already, and no callers that predate the change.
 */
export function renderOverview(buckets: Buckets, impactOf: ImpactOf | null): string[] {
  const rows: OverviewRow[] = [
    ...buckets.apiChanged.map((entry) => deltaRow("⚠", entry)),
    ...buckets.logicOnly.map((entry) => deltaRow("🔧", entry)),
    ...buckets.movedChanged
      .filter(
        ({ delta }) => !delta.apiChanged && !delta.logicChanged && delta.confidenceChanged !== true,
      )
      .map((entry) => deltaRow("🔀", entry)),
    ...buckets.confidenceOnly.map((entry) => deltaRow("🎚", entry)),
  ]
  if (rows.length < OVERVIEW_MIN_ROWS) return []
  const columns = ["", "Symbol", "File", "Rules", "Effects", "Calls"]
  const reach = impactOf === null ? [] : ["Callers", "Entry points"]
  return [
    ...tableHeader([...columns, ...reach]),
    ...rows.map((row) => {
      const cells = [
        row.mark,
        inlineCode(row.symbol.name),
        fileLine(row.symbol),
        row.rules,
        row.effects,
        row.calls,
      ]
      if (impactOf === null) return tableRow(cells)
      return tableRow([...cells, ...reachCells(impactOf(row.symbol))])
    }),
    "",
  ]
}

function reachCells(impact: Impact | null): string[] {
  if (impact === null) return ["", ""]
  const callers =
    impact.callers === 0 ? "—" : `${impact.callers} (${counted(impact.files, "file", "files")})`
  return [callers, entryPointsText(impact, 1, (rest) => ` +${rest}`)]
}

function deltaRow(mark: string, entry: ChangedEntry): OverviewRow {
  const { delta } = entry
  return {
    mark,
    symbol: entry.after,
    rules: counts(delta.rules),
    effects: counts(delta.effects),
    calls: counts(delta.calls),
  }
}

function counts(delta: ArrayDelta | undefined): string {
  if (delta === undefined) return ""
  return [
    delta.added.length === 0 ? "" : `+${delta.added.length}`,
    delta.removed.length === 0 ? "" : `−${delta.removed.length}`,
    delta.modified.length === 0 ? "" : `~${delta.modified.length}`,
  ]
    .filter((part) => part !== "")
    .join(" ")
}
