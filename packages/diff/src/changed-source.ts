import {
  type ChangedLine,
  type ChangedSource,
  type ChangedSourceOf,
  headSymbolOf,
  type Symbol as IRSymbol,
  type SymbolChange,
} from "@aburi/types"
import { longestCommonSubsequence } from "./sequence"

type Revision = ChangedLine["revision"]

/** A file's text in one revision, or null where it cannot be read. */
export type SourceText = (revision: Revision, file: string) => string | null

type Pair = Parameters<ChangedSourceOf>[0]

interface LineRange {
  readonly startLine: number
  readonly endLine: number
}

/**
 * Reads what changed inside a pair off the two texts. An owner's range holds its members, so the
 * lines of one that `changes` lists are left to that entry. Null where either text cannot be read.
 */
export function changedSourceReader(
  changes: readonly SymbolChange[],
  textOf: SourceText,
): ChangedSourceOf {
  const linesOf = linesByFile(textOf)
  const listed = { base: rangesByFile(changes, "base"), head: rangesByFile(changes, "head") }
  const read = ({ before, after }: Pair): ChangedSource | null => {
    const was = linesOf("base", before)
    const now = linesOf("head", after)
    if (was === null || now === null) return null
    const ownWas = linesOutside(was, rangesInside(before, listed.base))
    const ownNow = linesOutside(now, rangesInside(after, listed.head))
    const lines = differingLines(ownWas, ownNow, INDENTED_BLOCKS.has(after.language))
    const setAside = ownWas.length < was.length || ownNow.length < now.length
    return { lines, membersOnly: setAside && lines.length === 0 }
  }
  // A report asks for one pair several times over: whole, capped, and with and without its links.
  const known = new Map<Pair, ChangedSource | null>()
  return (change) => {
    let source = known.get(change)
    if (source === undefined) {
      source = read(change)
      known.set(change, source)
    }
    return source
  }
}

function linesOutside(
  lines: readonly ChangedLine[],
  ranges: readonly LineRange[],
): readonly ChangedLine[] {
  if (ranges.length === 0) return lines
  return lines.filter(
    ({ line }) => !ranges.some(({ startLine, endLine }) => startLine <= line && line <= endLine),
  )
}

function linesByFile(
  textOf: SourceText,
): (revision: Revision, symbol: IRSymbol) => ChangedLine[] | null {
  const read = new Map<string, readonly string[] | null>()
  return (revision, { source: { file, startLine, endLine } }) => {
    const key = `${revision}:${file}`
    let lines = read.get(key)
    if (lines === undefined) {
      lines = textOf(revision, file)?.split(/\r?\n/) ?? null
      read.set(key, lines)
    }
    return (
      lines
        ?.slice(startLine - 1, endLine)
        .map((text, index) => ({ revision, line: startLine + index, text })) ?? null
    )
  }
}

function rangesByFile(
  changes: readonly SymbolChange[],
  revision: Revision,
): ReadonlyMap<string, readonly LineRange[]> {
  const ranges = new Map<string, LineRange[]>()
  for (const change of changes) {
    const source = symbolIn(revision, change)?.source
    if (source === undefined) continue
    const inFile = ranges.get(source.file)
    if (inFile === undefined) ranges.set(source.file, [source])
    else inFile.push(source)
  }
  return ranges
}

function symbolIn(revision: Revision, change: SymbolChange): IRSymbol | null {
  if (revision === "head") return headSymbolOf(change)
  if ("before" in change) return change.before
  const inBase =
    change.status === "removed" || (change.status === "unknown" && change.absentFrom === "head")
  return inBase ? change.symbol : null
}

function rangesInside(
  { source: owner }: IRSymbol,
  listed: ReadonlyMap<string, readonly LineRange[]>,
): LineRange[] {
  return (listed.get(owner.file) ?? []).filter(
    ({ startLine, endLine }) =>
      startLine >= owner.startLine &&
      endLine <= owner.endLine &&
      endLine - startLine < owner.endLine - owner.startLine,
  )
}

/** The languages whose blocks are their indentation, so that a line moved in or out is an edit. */
const INDENTED_BLOCKS: ReadonlySet<string> = new Set(["py"])

function differingLines(
  was: readonly ChangedLine[],
  now: readonly ChangedLine[],
  indentedBlocks: boolean,
): ChangedLine[] {
  if (indentedBlocks) return differingBy(was, now, (text) => text.trimEnd())
  const differing = differingBy(was, now, (text) => text.trim())
  const telling = differing.filter(({ text }) => !BRACKETS_ALONE.test(text))
  return telling.length > 0 ? telling : differing
}

/** A line that only closes or opens what its neighbours hold. */
const BRACKETS_ALONE = /^[\s()[\]{};,]*$/

/** Beyond this many pairs of lines the ends the two sides share are all that is set aside. */
const COMPARED_PAIRS_LIMIT = 4_000_000

function differingBy(
  was: readonly ChangedLine[],
  now: readonly ChangedLine[],
  textOf: (text: string) => string,
): ChangedLine[] {
  const a = was.map(({ text }) => textOf(text))
  const b = now.map(({ text }) => textOf(text))
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end++
  }
  const inWas = a.slice(start, a.length - end)
  const inNow = b.slice(start, b.length - end)
  const shared =
    inWas.length * inNow.length > COMPARED_PAIRS_LIMIT
      ? []
      : longestCommonSubsequence(inWas, inNow).map(([x, y]) => [x + start, y + start] as const)
  const differing: ChangedLine[] = []
  let nextWas = start
  let nextNow = start
  for (const [sharedWas, sharedNow] of [...shared, [a.length - end, b.length - end] as const]) {
    differing.push(...was.slice(nextWas, sharedWas), ...now.slice(nextNow, sharedNow))
    nextWas = sharedWas + 1
    nextNow = sharedNow + 1
  }
  return differing.filter(({ text }) => text.trim() !== "")
}
