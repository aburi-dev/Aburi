import { counted } from "../format"
import { changedCallsText, changesCalls, deltaLines } from "./delta"
import { type EntryContext, renderChangedList } from "./entries"
import type { SectionNames } from "./headings"
import { indexChanged, movedRow, writtenElsewhere } from "./names-only"
import type { ChangedEntry } from "./partition"
import type { FoldedNames } from "./size-cap"

export interface OtherCode {
  readonly open: readonly string[]
  readonly folded: readonly string[]
  readonly summary: string
  readonly names: FoldedNames
}

const LEAD_IN = "_Code edited outside the API, rules, effects and middleware._"

/**
 * An entry that gained or lost a call is what a reviewer must not miss, a check that is no longer
 * made among them, so it stays outside the fold, and the size cap leaves its calls named.
 */
export function renderOtherCode(
  items: readonly ChangedEntry[],
  context: EntryContext,
  names: SectionNames,
): OtherCode {
  const inPlace = items.filter((entry) => entry.status === "changed")
  const recalling = inPlace.filter(({ delta }) => changesCalls(delta))
  const rest = inPlace.filter(({ delta }) => !changesCalls(delta))
  const moved = items.flatMap((entry) =>
    entry.status === "moved+changed"
      ? [
          {
            entry,
            row: movedRow(entry, context.locate),
            section: names.title("movedChanged"),
          },
        ]
      : [],
  )
  const says = (entry: ChangedEntry) =>
    deltaLines(entry, context.notes, context.sourceOf(entry)).some(({ kind }) => kind === "element")
  const bare = rest.filter((entry) => !says(entry))
  return {
    open:
      items.length === 0
        ? []
        : [LEAD_IN, "", ...renderChangedList(recalling, context), ...writtenElsewhere(moved)],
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
    summary: `${counted(rest.length, "symbol that makes", "symbols that make")} the same calls`,
    names: {
      open: [
        ...recalling.flatMap((entry) =>
          indexChanged([entry], context.locate).map((row) => withCalls(row, entry)),
        ),
        ...moved.map(({ entry, row, section }) => `${withCalls(row, entry)} · ${section}`),
      ],
      folded: indexChanged(rest, context.locate),
    },
  }
}

function withCalls(row: string, { delta }: ChangedEntry): string {
  return changesCalls(delta) ? `${row} · ${changedCallsText(delta)}` : row
}
