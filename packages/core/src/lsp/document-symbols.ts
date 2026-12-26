import type { Symbol as IRSymbol, SymbolId } from "@aburi/types"
import type { Position, Range } from "vscode-languageserver-protocol"
import { lastQnameSegment } from "../fingerprint/short-name"
import { DEFAULT_EXPORT_QNAME } from "../id"
import { DEFAULT_EXPORT_NAME } from "../import-edge"

interface NamedRange {
  name: string
  range: Range
  nameStart: Position
}

// A word right after `@` or `.` names the decorator itself, as in `@readonly m()`.
const TRAILING_MODIFIER =
  /(?:(?<![\p{ID_Continue}$@.#])(?:export|default|declare|abstract|class|static|public|private|protected|readonly|override|accessor|async|get|set)|\*)[ \t]*$/u

/** Where a Symbol's declaration starts and ends, as `SourceRange` counts columns. */
export type SourceColumns = Readonly<{ startColumn: number; endColumn: number }>

/** By Symbol, in the order given; null for one the answer places nowhere. */
export function columnsOf(
  entries: readonly unknown[],
  content: string,
  fileSymbols: readonly IRSymbol[],
): (SourceColumns | null)[] {
  const named = namedRangesInPreOrder(entries)
  let lines: string[] | null = null
  return fileSymbols.map((symbol) => {
    const line = symbol.source.startLine
    // tsserver starts a decorated declaration's range at its first decorator; the IR starts there
    // too, or below them where the decorators sit outside the node, never below the name's line.
    const match =
      named.find(
        (entry) =>
          entry.range.start.line + 1 === line && entry.name === lastQnameSegment(symbol.name),
      ) ??
      named.find(
        (entry) =>
          entry.range.start.line + 1 < line &&
          line <= entry.nameStart.line + 1 &&
          entry.name === lastQnameSegment(symbol.name),
      )
    if (match === undefined) return null
    lines ??= content.split(/\r\n|\r|\n/)
    if (match.nameStart.line >= lines.length) return null
    const startColumn = declarationStartColumn(match, line, lines)
    return startColumn === null ? null : { startColumn, endColumn: match.range.end.character + 1 }
  })
}

export function applyColumns(
  columns: readonly (SourceColumns | null)[],
  fileSymbols: readonly IRSymbol[],
  workingById: ReadonlyMap<SymbolId, IRSymbol>,
): void {
  fileSymbols.forEach((symbol, at) => {
    const found = columns[at] ?? null
    const working = workingById.get(symbol.id)
    if (found !== null && working !== undefined) working.source = { ...working.source, ...found }
  })
}

// The server gives no column for where a declaration starts after its decorators. Where the IR's
// line is the first decorator's own, the decorators are inside the node and the range is right.
function declarationStartColumn(
  entry: NamedRange,
  line: number,
  lines: readonly string[],
): number | null {
  const { start } = entry.range
  const startsOnLine = start.line + 1 === line
  if (startsOnLine && lines[start.line]?.[start.character] !== "@") return start.character + 1
  const declaration = walkBackOverModifiers(entry.nameStart, start, lines)
  if (declaration.line + 1 === line) return declaration.character + 1
  return startsOnLine ? start.character + 1 : null
}

function walkBackOverModifiers(
  name: Position,
  limit: Position,
  lines: readonly string[],
): Position {
  let found = name
  let line = name.line
  let end = name.character
  for (;;) {
    const before = (lines[line] ?? "").slice(0, end)
    const modifier = TRAILING_MODIFIER.exec(before)
    if (modifier !== null && (line > limit.line || modifier.index >= limit.character)) {
      found = { line, character: modifier.index }
      end = modifier.index
      continue
    }
    if (before.trim() !== "" || line <= limit.line) return found
    line -= 1
    end = (lines[line] ?? "").length
  }
}

/**
 * Reads `DocumentSymbol`s and `SymbolInformation`s alike, passing over an entry with no name or no
 * range it can use. A stack rather than recursion: the server chooses the tree's depth.
 */
function namedRangesInPreOrder(entries: readonly unknown[]): NamedRange[] {
  const named: NamedRange[] = []
  const stack = [...entries].reverse().map((entry) => ({ entry, topLevel: true }))
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const { entry, topLevel } = item
    if (!isRecord(entry)) continue
    const { name, children, location } = entry
    const flat = "range" in entry || !isRecord(location) ? null : location
    const range = flat === null ? entry.range : flat.range
    if (typeof name === "string" && isRange(range)) {
      const atTop = flat === null ? topLevel : (entry.containerName ?? "") === ""
      const nameRange = isRange(entry.selectionRange) ? entry.selectionRange : range
      named.push(namedRange(name, atTop, range, nameRange))
    }
    if (!Array.isArray(children)) continue
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ entry: children[i], topLevel: false })
    }
  }
  return named
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null
}

function isRange(value: unknown): value is Range {
  return isRecord(value) && isPosition(value.start) && isPosition(value.end)
}

function isPosition(value: unknown): value is Position {
  return isRecord(value) && isOffset(value.line) && isOffset(value.character)
}

function isOffset(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 0
}

// Only at the top is `default` the anonymous default export; a class member may be named `default`.
function namedRange(name: string, topLevel: boolean, range: Range, nameRange: Range): NamedRange {
  return {
    name: topLevel && name === DEFAULT_EXPORT_NAME ? DEFAULT_EXPORT_QNAME : name,
    range,
    nameStart: nameRange.start,
  }
}
