import type { ArrayDelta, Symbol as IRSymbol } from "@aburi/types"
import { counted, inlineCode, tableHeader, tableRow } from "../format"
import { changesCalls } from "./delta"
import type { SectionNames } from "./headings"
import { entryPointsText, type Impact, type ImpactOf } from "./impact"
import type { Locator } from "./locations"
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
 * Added Symbols have no row since their callers are as new as they are, and removed ones since the
 * head the callers are read from no longer has them; both sections are lists already.
 */
export function renderOverview(
  buckets: Buckets,
  impactOf: ImpactOf | null,
  locate: Locator,
  names: SectionNames,
): string[] {
  const rowed = new Set<ChangedEntry>([
    ...buckets.apiChanged,
    ...buckets.logicOnly,
    ...buckets.shapeOnly,
    ...buckets.internalApi,
    ...buckets.confidenceOnly,
  ])
  const rows: OverviewRow[] = [
    ...buckets.apiChanged.map((entry) => deltaRow(names.mark("api"), entry)),
    ...buckets.logicOnly.map((entry) => deltaRow(names.mark("logic"), entry)),
    ...buckets.internalApi.map((entry) => deltaRow(names.mark("internalApi"), entry)),
    ...buckets.movedChanged
      .filter((entry) => !rowed.has(entry))
      .map((entry) => deltaRow(names.mark("movedChanged"), entry)),
    ...buckets.confidenceOnly.map((entry) => deltaRow(names.mark("confidence"), entry)),
    ...buckets.otherCode
      .filter((entry) => entry.status === "changed" && changesCalls(entry.delta))
      .map((entry) => deltaRow(names.mark("otherCode"), entry)),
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
        locate.place(row.symbol, "head"),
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

function reachCells(impact: Impact): string[] {
  const callers =
    impact.callers === 0 ? "—" : `${impact.callers} (${counted(impact.files, "file", "files")})`
  return [
    callers,
    entryPointsText(impact.reach, 1, { more: (rest) => ` +${rest}`, stopped: " (partial)" }),
  ]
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
