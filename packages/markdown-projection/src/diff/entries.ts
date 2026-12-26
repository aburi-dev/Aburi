import {
  type ChangedSourceOf,
  type Symbol as IRSymbol,
  type LogicRename,
  logicChangedOnlyByRenames,
  type NotComparedFile,
  type PartlyReadChange,
  type SymbolDroppedToggled,
  type SymbolMoved,
  type SymbolMovedChanged,
  type SymbolRemoved,
  type SymbolUnknown,
} from "@aburi/types"
import { renderSymbolBlock } from "../component"
import {
  counted,
  inlineCode,
  parseErrors,
  type Revision,
  requireDropReason,
  symbolTitle,
} from "../format"
import { renderDeltaBody } from "./delta"
import { type CalleeNotes, renderDiffBlock, type Side, symbolLines } from "./diff-block"
import { type ImpactOf, impactLines, type TypeImpactOf, typeImpactLines } from "./impact"
import type { Locator } from "./locations"
import type { ChangedEntry, RenamedOnlyEntry } from "./partition"
import { routeLines } from "./routes"

/**
 * What an entry reads beyond its own Symbols: the callees' changes, the head's callers, and how
 * the report writes a location.
 */
export interface EntryContext {
  readonly notes: CalleeNotes
  /** Null without the head's call graph, or where it resolved no call. */
  readonly impactOf: ImpactOf | null
  /** Null without the head's Symbols. */
  readonly typeImpactOf: TypeImpactOf | null
  readonly sourceOf: ChangedSourceOf
  readonly locate: Locator
}

/** The revision an unknown entry's Symbol is read in: the one that did not skip its file. */
export function unknownRevision(item: SymbolUnknown): Revision {
  return item.absentFrom === "head" ? "base" : "head"
}

export function renderChangedList(items: readonly ChangedEntry[], context: EntryContext): string[] {
  const { impactOf } = context
  return items.flatMap((item) =>
    changedEntry(item, impactOf === null ? [] : impactLines(impactOf(item.after)), context),
  )
}

/** A data model is reached through the signatures that name it, not through calls. */
export function renderTypeChangeList(
  items: readonly ChangedEntry[],
  context: EntryContext,
): string[] {
  const { typeImpactOf } = context
  return items.flatMap((item) =>
    changedEntry(
      item,
      typeImpactOf === null ? [] : typeImpactLines(typeImpactOf(item.after)),
      context,
    ),
  )
}

function changedEntry(
  item: ChangedEntry,
  impact: readonly string[],
  context: EntryContext,
): string[] {
  return [
    `### ${symbolTitle(item.after)}`,
    `**File**: ${context.locate.place(item.after, "head")}`,
    ...(item.status === "moved+changed" ? [movedLine(item, context.locate)] : []),
    ...(logicChangedOnlyByRenames(item.delta)
      ? [`**Logic changed only by renames**: ${renamesText(item.delta.logicRenames)}`]
      : []),
    ...routeLines(item.after),
    ...impact,
    "",
    ...renderDeltaBody(item, context.notes, context.sourceOf(item)),
    "",
  ]
}

function movedLine(item: SymbolMoved | SymbolMovedChanged, locate: Locator): string {
  return `**Moved**: ${moveRoute(item.before, item.after, locate)} ${pairedBy(item)}`
}

/** The row already carries the head's `file:line`, so only the base side is named. */
export function movedFrom(
  { before, after }: { before: IRSymbol; after: IRSymbol },
  locate: Locator,
): string {
  if (before.source.file !== after.source.file) {
    if (before.name === after.name) return ` (from ${inlineCode(before.source.file)})`
    return ` (from ${inlineCode(before.name)} in ${inlineCode(before.source.file)})`
  }
  return ` (from ${inlineCode(before.name)} at ${locate.line(before, "base")})`
}

export function renderAdded(symbols: readonly IRSymbol[], context: EntryContext): string[] {
  // Who calls a new Symbol is new as well, and the Slice View draws it.
  return symbols.flatMap((symbol) => sidedEntry(symbol, "+", [], context))
}

export function renderRemoved(items: readonly SymbolRemoved[], context: EntryContext): string[] {
  return items.flatMap((item) => {
    const survivor = item.duplicateOf ?? null
    const duplicate =
      survivor === null
        ? []
        : [`**Duplicate of**: ${inlineCode(survivor)}, which holds the same body`]
    return sidedEntry(item.symbol, "-", duplicate, context)
  })
}

function sidedEntry(
  symbol: IRSymbol,
  sign: Side,
  extraRows: readonly string[],
  context: EntryContext,
): string[] {
  const block = renderDiffBlock(symbolLines(symbol, sign, context.notes))
  return [
    `### ${symbolTitle(symbol)}`,
    `**File**: ${context.locate.place(symbol, sign === "-" ? "base" : "head")}`,
    ...routeLines(symbol),
    ...extraRows,
    ...(block.length === 0 ? [] : ["", ...block]),
    "",
  ]
}

export function renderUnknown(items: readonly SymbolUnknown[], locate: Locator): string[] {
  // One side's hashes explain nothing a reviewer could compare them with, so none are shown.
  return items.flatMap((item) => {
    const revision = unknownRevision(item)
    return [
      `### ${symbolTitle(item.symbol)}`,
      `**File**: ${locate.place(item.symbol, revision)}`,
      `**Why**: ${unknownExplanation(item)}`,
      ...routeLines(item.symbol),
      ...renderSymbolBlock(item.symbol, { fingerprint: false, calls: "inline", revision }).slice(1),
      "",
    ]
  })
}

function unknownExplanation(item: SymbolUnknown): string {
  const side = item.absentFrom
  const fate = side === "head" ? "may still exist" : "may not be new"
  return `the ${side} scan skipped ${skippedFile(item)} (${item.reason}), so this Symbol ${fate}`
}

export function skippedFile(item: SymbolUnknown): string {
  if (item.lostPath === undefined) return inlineCode(item.symbol.source.file)
  return `this file under its ${item.absentFrom} name, ${inlineCode(item.lostPath)}`
}

export function renderNotCompared(files: readonly NotComparedFile[]): string[] {
  if (files.length === 0) return []
  const rows: string[] = []
  for (const file of files) {
    const reasons =
      file.baseReason === file.headReason
        ? `${file.baseReason} on both`
        : `${file.baseReason} at base, ${file.headReason} at head`
    rows.push(`- ${renamedPath(file)} — ${reasons}`)
  }
  rows.push("")
  return rows
}

// A renamed file is one entry under two names; the base's is the one its document records.
function renamedPath(file: { readonly path: string; readonly basePath?: string }): string {
  return file.basePath === undefined
    ? inlineCode(file.path)
    : `${inlineCode(file.path)} (renamed from ${inlineCode(file.basePath)})`
}

export function renderPartlyRead(files: readonly PartlyReadChange[], locate: Locator): string[] {
  if (files.length === 0) return []
  return [
    "The parser could not read all of these files, and nothing shows that they are the same in both revisions, so a change in them can be missing from this report.",
    "",
    ...files.map((file) => {
      const readings = [
        ...partialReading(file.base, file.basePath ?? file.path, "base", locate),
        ...partialReading(file.head, file.path, "head", locate),
      ]
      return `- ${renamedPath(file)} — ${readings.join("; ")}`
    }),
    "",
  ]
}

function partialReading(
  reading: PartlyReadChange["base"],
  file: string,
  revision: Revision,
  locate: Locator,
): string[] {
  if (reading === null) return []
  if ("skipReason" in reading) return [`${reading.skipReason} at ${revision}`]
  return [parseErrors(reading.errorCount, locate.fileLine(file, reading.firstErrorLine, revision))]
}

export function moveRoute(before: IRSymbol, after: IRSymbol, locate: Locator): string {
  if (before.source.file !== after.source.file) {
    if (before.name === after.name) {
      return `from ${inlineCode(before.source.file)} to ${inlineCode(after.source.file)}`
    }
    return (
      `from ${inlineCode(before.name)} in ${inlineCode(before.source.file)}` +
      ` to ${inlineCode(after.name)} in ${inlineCode(after.source.file)}`
    )
  }
  return (
    `within ${inlineCode(after.source.file)} from ${inlineCode(before.name)} (${locate.line(before, "base")})` +
    ` to ${inlineCode(after.name)} (${locate.line(after, "head")})`
  )
}

/**
 * The rationale value of a pair made on its members or its routes is stage 4's, but no name or
 * signature was scored for it; the count says how many it rests on.
 */
function pairedBy(entry: SymbolMoved | SymbolMovedChanged): string {
  const rationale = inlineCode(entry.rationale)
  if (entry.throughMembers !== undefined) {
    return `(${rationale} through ${counted(entry.throughMembers, "member", "members")})`
  }
  if (entry.throughRoutes !== undefined) {
    return `(${rationale} through ${counted(entry.throughRoutes, "route", "routes")})`
  }
  return `(${rationale})`
}

/** The moves into another Component, headed by the two each group of them left and entered. */
export function renderRelocated(items: readonly SymbolMoved[], locate: Locator): string[] {
  const between = new Map<string, SymbolMoved[]>()
  for (const entry of items) {
    const components = `${componentText(entry.before)} to ${componentText(entry.after)}`
    const moves = between.get(components)
    if (moves === undefined) between.set(components, [entry])
    else moves.push(entry)
  }
  return [...between].flatMap(([components, moves]) => [
    `**From ${components}**`,
    "",
    ...renderMoved(moves, locate),
    "",
  ])
}

function componentText(symbol: IRSymbol): string {
  const component = symbol.component ?? null
  return component === null ? "no Component" : `Component ${inlineCode(component)}`
}

/**
 * A file that moved takes its Symbols with it, so the Symbols that kept their names along one
 * route share one row; a rename names itself in its route, and stays a row of its own.
 */
export function renderMoved(items: readonly SymbolMoved[], locate: Locator): string[] {
  const rows: { route: string; names: string[] }[] = []
  const shared = new Map<string, string[]>()
  for (const entry of items) {
    const route = `${moveRoute(entry.before, entry.after, locate)} ${pairedBy(entry)}`
    const keepsName =
      entry.before.source.file !== entry.after.source.file && entry.before.name === entry.after.name
    if (!keepsName) {
      rows.push({ route, names: [] })
      continue
    }
    const names = shared.get(route)
    if (names !== undefined) {
      names.push(inlineCode(entry.after.name))
      continue
    }
    const first = [inlineCode(entry.after.name)]
    shared.set(route, first)
    rows.push({ route, names: first })
  }
  return rows.map(({ route, names }) =>
    names.length === 0 ? `- ${route}` : `- ${names.join(", ")}: ${route}`,
  )
}

export function renderDroppedToggled(items: readonly SymbolDroppedToggled[]): string[] {
  const toDropped = items.filter((entry) => entry.direction === "to-dropped")
  const toKept = items.filter((entry) => entry.direction === "to-kept")
  const rows: string[] = []
  if (toDropped.length > 0) {
    rows.push(`**${toDropped.length} to-dropped**`)
    for (const entry of toDropped) {
      rows.push(`- ${inlineCode(entry.after.id)} — ${inlineCode(requireDropReason(entry.after))}`)
    }
  }
  if (toKept.length > 0) {
    if (rows.length > 0) rows.push("")
    rows.push(`**${toKept.length} to-kept**`)
    for (const entry of toKept) rows.push(`- ${inlineCode(entry.after.id)}`)
  }
  return rows
}

export function renderRenamedOnly(items: readonly RenamedOnlyEntry[], locate: Locator): string[] {
  return items.map(
    (entry) =>
      `- ${inlineCode(entry.after.name)} (${locate.place(entry.after, "head")}): ${renamesText(entry.delta.logicRenames)}`,
  )
}

const RENAMED_KIND_WORDS: Readonly<Record<LogicRename["kind"], string>> = {
  symbol: "",
  field: "field ",
  parameter: "parameter ",
}

function renamesText(renames: readonly LogicRename[]): string {
  return renames
    .map(
      (rename) =>
        `${RENAMED_KIND_WORDS[rename.kind]}${inlineCode(rename.from)} → ${inlineCode(rename.to)}`,
    )
    .join(", ")
}
