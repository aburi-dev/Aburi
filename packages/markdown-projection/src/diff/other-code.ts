import { counted } from "../format"
import { changesCalls, deltaLines } from "./delta"
import { type EntryContext, renderChangedList } from "./entries"
import type { SectionNames } from "./headings"
import { indexChanged, movedRow, writtenElsewhere } from "./names-only"
import type { ChangedEntry } from "./partition"

export interface OtherCode {
  readonly open: readonly string[]
  readonly folded: readonly string[]
  readonly summary: string
}

const LEAD_IN = "_Code edited outside the API, rules, effects and middleware._"

/**
 * An entry that gained or lost a call is what a reviewer must not miss, a check that is no longer
 * made among them, so it stays outside the fold.
 */
export function renderOtherCode(
  items: readonly ChangedEntry[],
  context: EntryContext,
  names: SectionNames,
): OtherCode {
  const inPlace = items.filter((entry) => entry.status === "changed")
  const moved = items.filter((entry) => entry.status === "moved+changed")
  const recalling = inPlace.filter(({ delta }) => changesCalls(delta))
  const rest = inPlace.filter(({ delta }) => !changesCalls(delta))
  const says = (entry: ChangedEntry) =>
    deltaLines(entry, context.notes, context.sourceOf(entry)).some(({ kind }) => kind === "element")
  const bare = rest.filter((entry) => !says(entry))
  return {
    open:
      items.length === 0
        ? []
        : [
            LEAD_IN,
            "",
            ...renderChangedList(recalling, context),
            ...writtenElsewhere(
              moved.map((entry) => ({
                row: movedRow(entry, context.locate),
                section: names.title("movedChanged"),
              })),
            ),
          ],
    folded: [
      // Who calls it is told where a call changed; one line edited is not worth the walk.
      ...renderChangedList(rest.filter(says), { ...context, impactOf: null }),
      ...bare.flatMap((entry) => {
        const members = context.sourceOf(entry)?.membersOnly === true
        return indexChanged([entry], context.locate).map((row) =>
          members ? `${row} (only members listed on their own changed)` : row,
        )
      }),
    ],
    summary: `${counted(rest.length, "symbol", "symbols")} whose calls stayed the same`,
  }
}
