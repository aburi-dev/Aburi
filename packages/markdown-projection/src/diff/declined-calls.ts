import type { DeclinedCall } from "@aburi/types"
import { compareStrings, inlineCode, symbolIdParts, targetText } from "../format"
import type { Locator } from "./locations"

/** The calls the head gained whose effect a plugin recognised as its own and could not name. */
export function renderDeclinedCalls(added: readonly DeclinedCall[], locate: Locator): string[] {
  if (added.length === 0) return []
  const rows = added.flatMap((call) => {
    const parts = symbolIdParts(call.symbolId)
    return parts === null ? [] : [{ call, ...parts }]
  })
  rows.sort(
    (a, b) =>
      compareStrings(a.file, b.file) ||
      a.call.line - b.call.line ||
      compareStrings(a.call.target, b.call.target) ||
      compareStrings(a.call.plugin, b.call.plugin),
  )
  return [
    "_New calls a plugin knows as its library's and cannot say the effect of:_",
    "",
    ...rows.map(
      ({ call, file, name }) =>
        `- ${inlineCode(targetText(call.target))} in ${inlineCode(name)} — ${locate.at(file, call.line, "head")} · ${inlineCode(call.reason)}`,
    ),
    "",
  ]
}
