import { joinWithAnd, renderDocument } from "../format"

export interface Section {
  readonly title: string
  readonly lines: readonly string[]
  readonly short?: readonly string[]
  /** What it shows outside its fold as it is, and only the names of what the fold holds. */
  readonly partial?: readonly string[]
  /** The rows of the names-only form, which a section too long for it lists as many of as fit. */
  readonly names?: Names
  /** Left out, and named, in any report the size cap changes: it restates the sections below. */
  readonly yieldsFirst?: boolean
  /**
   * The sections whose entries this one leaves things to, and the lines it shows instead in a
   * report where any of them is not shown whole.
   */
  readonly reliesOn?: { readonly sections: ReadonlySet<Section>; readonly lines: readonly string[] }
}

interface Names {
  readonly heading: string
  readonly rows: readonly string[]
  /** Which rows sit in the section's fold, from the first of them down, and what it is headed. */
  readonly fold?: { readonly from: number; readonly summary: string }
}

export type Shown =
  | { readonly kind: "full" }
  | { readonly kind: "partial"; readonly lines: readonly string[] }
  | { readonly kind: "short"; readonly lines: readonly string[] }
  | { readonly kind: "cut"; readonly lines: readonly string[] }
  | { readonly kind: "omitted" }

export type Arrangement = ReadonlyArray<{ readonly section: Section; readonly shown: Shown }>

const FULL: Shown = { kind: "full" }
const OMITTED: Shown = { kind: "omitted" }

const NAMES_ONLY_LINE =
  "_Names and locations only: the full entries did not fit within the size cap._"

export function plainSection(
  title: string,
  body: readonly string[],
  namesOnly?: readonly string[],
): Section | null {
  if (body.length === 0) return null
  const heading = headingOf(title)
  const lines = [heading, "", ...body, ""]
  const short =
    namesOnly === undefined ? undefined : [heading, "", NAMES_ONLY_LINE, "", ...namesOnly, ""]
  return {
    title,
    lines,
    ...(short === undefined || byteLength(short) >= byteLength(lines) ? {} : { short }),
    ...(namesOnly === undefined ? {} : { names: { heading, rows: namesOnly } }),
  }
}

export function yieldingSection(title: string, body: readonly string[]): Section | null {
  const section = plainSection(title, body)
  return section === null ? null : { ...section, yieldsFirst: true }
}

export function relyingSection(
  title: string,
  body: readonly string[],
  reliedOn: readonly (Section | null)[],
  bodyWithoutThem: readonly string[],
): Section | null {
  const section = plainSection(title, body)
  if (section === null) return null
  const sections = new Set(reliedOn.filter((other): other is Section => other !== null))
  const lines = [headingOf(title), "", ...bodyWithoutThem, ""]
  return { ...section, reliesOn: { sections, lines } }
}

function cutLines(names: Names, count: number): string[] {
  const { heading, rows } = names
  return [
    heading,
    "",
    ...namedRows(
      names,
      `_Names and locations of the first ${count} of ${rows.length} entries: the rest did not fit within the size cap._`,
      rows.slice(0, count),
      `- … and ${rows.length - count} more`,
    ),
  ]
}

/** The first rows of `names`, in the fold from where it starts, `last` after them. */
function namedRows(
  { fold: folding }: Names,
  note: string,
  rows: readonly string[],
  ...last: readonly string[]
): string[] {
  if (folding === undefined) return [note, "", ...rows, ...last, ""]
  const { from, summary } = folding
  if (from === 0) return fold(summary, [note, "", ...rows, ...last])
  if (rows.length <= from) return [note, "", ...rows, ...last, ""]
  return [note, "", ...rows.slice(0, from), "", ...fold(summary, [...rows.slice(from), ...last])]
}

/** The rows a section with a fold lists its entries by, outside it and in it. */
export interface FoldedNames {
  readonly open: readonly string[]
  readonly folded: readonly string[]
}

/** A folded list below lines a reviewer sees without opening it; either may be empty. */
export function partlyFoldedSection(
  title: string,
  open: readonly string[],
  body: readonly string[],
  summary: string,
  names?: FoldedNames,
): Section | null {
  if (open.length === 0 && body.length === 0) return null
  const heading = headingOf(title)
  const lines = [heading, "", ...open, ...(body.length === 0 ? [] : fold(summary, body))]
  if (names === undefined) return { title, lines }
  const { folded } = names
  const partial =
    names.open.length === 0 || folded.length === 0
      ? []
      : [heading, "", ...open, ...fold(summary, [NAMES_ONLY_LINE, "", ...folded])]
  const section = withFoldedNames({ title, lines }, heading, names, summary)
  return partial.length === 0 || byteLength(partial) >= byteLength(lines)
    ? section
    : { ...section, partial }
}

function withFoldedNames(
  section: Section,
  heading: string,
  { open, folded }: FoldedNames,
  summary: string,
): Section {
  const rows = [...open, ...folded]
  const names: Names = { heading, rows, fold: { from: open.length, summary } }
  const short = [heading, "", ...namedRows(names, NAMES_ONLY_LINE, rows)]
  return {
    ...section,
    ...(byteLength(short) >= byteLength(section.lines) ? {} : { short }),
    names,
  }
}

export function foldedSection(
  title: string,
  body: readonly string[],
  summary: string,
  namesOnly?: readonly string[],
): Section | null {
  if (body.length === 0) return null
  const heading = headingOf(title)
  const lines = [heading, "", ...fold(summary, body)]
  if (namesOnly === undefined) return { title, lines }
  return withFoldedNames({ title, lines }, heading, { open: [], folded: namesOnly }, summary)
}

function fold(summary: string, body: readonly string[]): string[] {
  return ["<details>", `<summary>${summary}</summary>`, "", ...body, "", "</details>", ""]
}

function headingOf(title: string): string {
  return `## ${title}`
}

function byteLength(lines: readonly string[]): number {
  return Buffer.byteLength(lines.join("\n"), "utf8")
}

export interface Cap {
  readonly maxBytes: number | undefined
  readonly fullReportLocation: string | undefined
  /** The locations were written without their links to fit `maxBytes`, which the note says. */
  readonly linksLeftOut: boolean
}

export function assemble(
  heading: readonly string[],
  sections: readonly Section[],
  { maxBytes, fullReportLocation, linksLeftOut }: Cap,
): string {
  if (maxBytes === undefined) {
    return renderDocument([...heading, ...sections.flatMap((section) => [...section.lines])])
  }

  const render = (arrangement: Arrangement, unachievable: boolean): string =>
    renderDocument([
      ...heading,
      ...omissionNote(arrangement, { maxBytes, fullReportLocation, linksLeftOut }, unachievable),
      ...arrangement.flatMap(({ section, shown }) => linesIn(section, shown, arrangement)),
    ])
  const size = (arrangement: Arrangement): number =>
    Buffer.byteLength(render(arrangement, false), "utf8")

  const whole = sections.map((section) => ({ section, shown: FULL }))
  if (size(whole) <= maxBytes) return render(whole, false)
  // A section that restates the others goes as soon as anything must, before any other shrinks.
  // It opens the document, so naming it first keeps the note in document order.
  const yielded = sections
    .filter((section) => section.yieldsFirst === true)
    .map((section) => ({ section, shown: OMITTED }))
  const rest = sections.filter((section) => section.yieldsFirst !== true)
  const withYielded = (arrangement: Arrangement): Arrangement => [...yielded, ...arrangement]
  const sizeOfRest = (arrangement: Arrangement): number => size(withYielded(arrangement))
  const restWhole = rest.map((section) => ({ section, shown: FULL }))
  if (sizeOfRest(restWhole) <= maxBytes) return render(withYielded(restWhole), false)
  const arrangement = arrangeWithin(rest, sizeOfRest, maxBytes)
  if (sizeOfRest(arrangement) <= maxBytes) {
    return render(withYielded(cutIntoRoom(arrangement, sizeOfRest, maxBytes)), false)
  }
  return render(
    sections.map((section) => ({ section, shown: OMITTED })),
    true,
  )
}

type Row = { readonly section: Section; shown: Shown }

/** Sizes are the whole document's, note included: naming a section there costs bytes too. */
export function arrangeWithin(
  sections: readonly Section[],
  size: (arrangement: Arrangement) => number,
  maxBytes: number,
): Arrangement {
  const rows = sections.map((section): Row => ({ section, shown: OMITTED }))
  const formsShown = (): Shown[] => rows.map(({ shown }) => shown)
  const showAs = (forms: readonly Shown[]): void => {
    for (const [index, row] of rows.entries()) row.shown = forms[index] ?? OMITTED
  }
  const place = (row: Row, index: number): void => {
    const before = formsShown()
    let best: { forms: Shown[]; bytes: number } | null = null
    for (const shown of formsOf(row.section)) {
      row.shown = shown
      const bytes = size(rows)
      if (best === null || bytes < best.bytes) {
        const ordered = orderBelow(rows, index, size, bytes)
        if (ordered !== null && ordered <= maxBytes) {
          best = { forms: formsShown(), bytes }
        }
      }
      showAs(before)
    }
    showAs(best?.forms ?? before)
  }
  const wholeFromTop = (): void => {
    for (const row of rows) {
      const shown = row.shown
      if (shown.kind !== "short" && shown.kind !== "partial") continue
      const fits = [...longerFormsOf(row.section), shown].find((longer) => {
        row.shown = longer
        return size(rows) <= maxBytes
      })
      row.shown = fits ?? shown
      if (row.shown.kind !== "full") return
    }
  }

  for (const [index, row] of rows.entries()) place(row, index)
  // A section placed or made whole later leaves the note, which can free room for one omitted
  // earlier. A section once shown is never omitted again, so the loop ends.
  for (let putBack = true; putBack; ) {
    wholeFromTop()
    putBack = false
    for (const [index, row] of rows.entries()) {
      if (row.shown.kind !== "omitted") continue
      place(row, index)
      if (row.shown.kind !== "omitted") putBack = true
    }
  }
  return rows
}

/**
 * Runs after the passes, so the sections they placed keep their forms, but for the full lists below
 * a cut one, which give way to names-only as they do below a names-only one, and a cut takes only
 * room nothing more important could use. Each list cut leaves the rest of the room to the ones below.
 */
export function cutIntoRoom(
  arrangement: Arrangement,
  size: (arrangement: Arrangement) => number,
  maxBytes: number,
): Arrangement {
  let current = arrangement
  for (const [index, { section, shown }] of arrangement.entries()) {
    if (shown.kind !== "omitted" || section.names === undefined) continue
    current = cutAt(current, index, section.names, size, maxBytes)
  }
  return current
}

function cutAt(
  arrangement: Arrangement,
  index: number,
  names: Names,
  size: (arrangement: Arrangement) => number,
  maxBytes: number,
): Arrangement {
  const cut = (count: number): Shown => ({ kind: "cut", lines: cutLines(names, count) })
  const rows = arrangement.map(
    ({ section, shown }, at): Row => ({ section, shown: at === index ? cut(1) : shown }),
  )
  // Which lists below give way does not depend on how many names the cut shows.
  if (orderBelow(rows, index, size, size(rows)) === null) return arrangement
  const cutTo = (count: number): Arrangement =>
    rows.map(({ section, shown }, at) => ({ section, shown: at === index ? cut(count) : shown }))
  // Every name fitting would be the names-only form, which the passes already tried.
  let fits = 0
  let fitsNot = names.rows.length
  while (fitsNot - fits > 1) {
    const count = Math.floor((fits + fitsNot) / 2)
    if (size(cutTo(count)) <= maxBytes) fits = count
    else fitsNot = count
  }
  return fits === 0 ? arrangement : cutTo(fits)
}

/** The forms above names alone that a section can be put back to, the longest first. */
function longerFormsOf({ partial }: Section): Shown[] {
  return partial === undefined ? [FULL] : [FULL, { kind: "partial", lines: partial }]
}

/** Whole first, so that a tie keeps the section whole. */
function formsOf(section: Section): Shown[] {
  return section.short === undefined ? [FULL] : [FULL, { kind: "short", lines: section.short }]
}

/** A less important list gives way rather than cost the section at `index` its place. */
function orderBelow(
  rows: readonly Row[],
  index: number,
  size: (arrangement: Arrangement) => number,
  bytes: number,
): number | null {
  let current = bytes
  for (;;) {
    const next = firstOutOfOrder(rows, size, current)
    if (next === null) return current
    if (next.index <= index) return null
    next.row.shown = next.short
    current = next.bytes
  }
}

/** On a tie a list stays whole below a shortened one: whole shows more for the same bytes. */
function firstOutOfOrder(
  rows: readonly Row[],
  size: (arrangement: Arrangement) => number,
  bytes: number,
): { index: number; row: Row; short: Shown; bytes: number } | null {
  let shortAbove = false
  for (const [index, row] of rows.entries()) {
    const { section, shown } = row
    if (section.short === undefined) continue
    if ((shown.kind !== "full" && shown.kind !== "partial") || !shortAbove) {
      if (shown.kind !== "full" && shown.kind !== "omitted") shortAbove = true
      continue
    }
    const short: Shown = { kind: "short", lines: section.short }
    row.shown = short
    const shorter = size(rows)
    row.shown = shown
    if (shorter < bytes) return { index, row, short, bytes: shorter }
  }
  return null
}

function linesIn(section: Section, shown: Shown, arrangement: Arrangement): readonly string[] {
  switch (shown.kind) {
    case "full":
      return fullLines(section, arrangement)
    case "partial":
    case "short":
    case "cut":
      return shown.lines
    case "omitted":
      return []
  }
}

function fullLines(section: Section, arrangement: Arrangement): readonly string[] {
  const { reliesOn } = section
  if (reliesOn === undefined) return section.lines
  const whole = arrangement.every(
    ({ section: other, shown }) => !reliesOn.sections.has(other) || shown.kind === "full",
  )
  return whole ? section.lines : reliesOn.lines
}

function omissionNote(
  arrangement: Arrangement,
  { maxBytes, fullReportLocation, linksLeftOut }: Cap & { readonly maxBytes: number },
  unachievable: boolean,
): string[] {
  const titlesShown = (kind: Shown["kind"]) =>
    arrangement.filter(({ shown }) => shown.kind === kind).map(({ section }) => section.title)
  const groups = [
    {
      label: "Names only in the fold",
      titles: titlesShown("partial"),
      claim: "names only in the fold",
      passive: false,
    },
    { label: "Names only", titles: titlesShown("short"), claim: "names only", passive: false },
    { label: "Cut short", titles: titlesShown("cut"), claim: "cut short", passive: true },
    { label: "Omitted", titles: titlesShown("omitted"), claim: "omitted", passive: true },
  ].filter(({ titles }) => titles.length > 0)
  if (groups.length === 0 && !linksLeftOut) {
    return unachievable
      ? [`> ⚠ This report could not be brought within ${maxBytes} bytes.`, ""]
      : []
  }
  const budget = unachievable
    ? `and this report still could not be brought within ${maxBytes} bytes`
    : `to keep this report within ${maxBytes} bytes`
  const pointer =
    fullReportLocation === undefined
      ? "The full report is the same diff rendered without a size cap."
      : `The full report, the same diff without a size cap, is ${fullReportLocation}.`
  const claimOf = ({ claim, passive, titles }: (typeof groups)[number]): string =>
    `**${countSections(titles.length, passive)} ${claim}**`
  const [only] = groups
  if (only !== undefined && groups.length === 1 && !linksLeftOut) {
    return [`> ⚠ ${claimOf(only)} ${budget}: ${only.titles.join(", ")}. ${pointer}`, ""]
  }
  const claims = joinWithAnd([
    ...(linksLeftOut ? ["**Locations are not linked**"] : []),
    ...groups.map(claimOf),
  ])
  const lists = groups.map(({ label, titles }) => ` ${label}: ${titles.join(", ")}.`).join("")
  return [`> ⚠ ${claims} ${budget}.${lists} ${pointer}`, ""]
}

function countSections(count: number, passive = false): string {
  if (passive) return count === 1 ? "1 section was" : `${count} sections were`
  return count === 1 ? "1 section lists" : `${count} sections list`
}
