import type { DeclinedCall, DeclinedCallChange } from "@aburi/types"
import { compareStrings, inlineCode, symbolIdParts, targetText } from "../format"
import type { Locator } from "./locations"

/** The calls one row tells: those that read alike where nothing says which of them is new. */
interface Row {
  readonly call: DeclinedCall
  readonly lines: readonly number[]
  readonly count: number
}

/** The calls the head gained whose effect a plugin recognised as its own and could not name. */
export function renderDeclinedCalls(
  added: readonly DeclinedCallChange[],
  locate: Locator,
): string[] {
  if (added.length === 0) return []
  const rows = rowsOf(added).flatMap((row) => {
    const parts = symbolIdParts(row.call.symbolId)
    return parts === null ? [] : [{ ...row, ...parts }]
  })
  rows.sort(
    (a, b) =>
      compareStrings(a.file, b.file) ||
      (a.lines[0] ?? 0) - (b.lines[0] ?? 0) ||
      compareStrings(a.call.target, b.call.target) ||
      compareStrings(a.call.plugin, b.call.plugin),
  )
  return [
    "_New calls a plugin knows as its library's and cannot say the effect of:_",
    "",
    ...rows.map(({ call, lines, count, file, name }) => {
      const at = lines.map((line) => locate.at(file, line, "head")).join(", ")
      const which = lines.length > 1 ? `, ${count === 1 ? "one" : count} of them new` : ""
      return `- ${inlineCode(targetText(call.target))} in ${inlineCode(name)} — ${at}${which} · ${inlineCode(call.reason)}`
    }),
    "",
  ]
}

function rowsOf(added: readonly DeclinedCallChange[]): Row[] {
  const rows: Row[] = []
  const unplaced = new Map<string, Row>()
  for (const { call, amongLines } of added) {
    if (amongLines === undefined) {
      rows.push({ call, lines: [call.line], count: 1 })
      continue
    }
    const key = JSON.stringify([call.plugin, call.symbolId, call.target, call.reason])
    const count = (unplaced.get(key)?.count ?? 0) + 1
    unplaced.set(key, { call, lines: amongLines, count })
  }
  return [...rows, ...unplaced.values()]
}
