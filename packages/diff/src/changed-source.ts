import {
  type ChangedLine,
  type ChangedSource,
  type ChangedSourceOf,
  type Symbol as IRSymbol,
  listedMembersIn,
  type SymbolChange,
} from "@aburi/types"
import { codeLines } from "./code-lines"
import { nameRewriter } from "./renames/explain"
import { longestCommonSubsequence } from "./sequence"

type Revision = ChangedLine["revision"]

/** A file's text in one revision, or null where it cannot be read. */
export type SourceText = (revision: Revision, file: string) => string | null

type Pair = Parameters<ChangedSourceOf>[0]

/** A line with its code, comments out, indented from where its Symbol starts. */
interface CodeLine extends ChangedLine {
  readonly code: string
}

/** The lines of a Symbol that are its own, and whether others of its range are not. */
interface OwnLines {
  readonly lines: readonly CodeLine[]
  readonly setAside: boolean
}

/**
 * Reads what changed inside a pair off the two texts. An owner's range holds its members, so the
 * lines of one that `changes` lists are left to that entry, and a line a rename the entry names
 * accounts for is none. Null where either text cannot be read.
 */
export function changedSourceReader(
  changes: readonly SymbolChange[],
  textOf: SourceText,
): ChangedSourceOf {
  const ownLinesOf = ownLinesReader(changes, textOf)
  const read = (pair: Pair): ChangedSource | null => {
    const { before, after } = pair
    const was = ownLinesOf("base", before)
    const now = ownLinesOf("head", after)
    if (was === null || now === null) return null
    const rewrite = nameRewriter(pair)
    const renamed = was.lines.map((line) => ({ ...line, code: rewrite(line.code) }))
    const setAside = was.setAside || now.setAside
    if (setAside && sameCode(renamed, now.lines)) return { lines: [], membersOnly: true }
    const lines = differingLines(renamed, now.lines, INDENTED_BLOCKS.has(after.language))
    return {
      lines: lines.map(({ revision, line, text }) => ({ revision, line, text })),
      membersOnly: false,
    }
  }
  // A report asks for one pair several times over: whole, capped, and with and without its links.
  const known = new Map<string, ChangedSource | null>()
  return (change) => {
    const key = JSON.stringify([change.before.id, change.after.id])
    let source = known.get(key)
    if (source === undefined) {
      source = read(change)
      known.set(key, source)
    }
    return source
  }
}

function ownLinesReader(
  changes: readonly SymbolChange[],
  textOf: SourceText,
): (revision: Revision, symbol: IRSymbol) => OwnLines | null {
  const listedMembersOf = listedMembersIn(changes)
  const fileOf = fileReader(textOf)
  return (revision, symbol) => {
    const file = fileOf(revision, symbol)
    if (file === null) return null
    const { startLine, endLine } = symbol.source
    const members = listedMembersOf(revision, symbol)
    // A member can share the line its owner opens or closes on. Where indentation closes the owner,
    // its last line is a member's alone.
    const last = INDENTED_BLOCKS.has(symbol.language) ? null : endLine
    const isMembers = (line: number): boolean =>
      line !== startLine &&
      line !== last &&
      members.some((member) => member.startLine <= line && line <= member.endLine)
    const indent = /^\s*/.exec(file.text[startLine - 1] ?? "")?.[0] ?? ""
    const lines: CodeLine[] = []
    let setAside = false
    for (let line = startLine; line <= Math.min(endLine, file.text.length); line++) {
      if (isMembers(line)) {
        setAside = true
        continue
      }
      const code = file.code[line - 1] ?? ""
      if (code === "") continue
      lines.push({
        revision,
        line,
        text: file.text[line - 1] ?? "",
        code: code.startsWith(indent) ? code.slice(indent.length) : code,
      })
    }
    return { lines, setAside }
  }
}

interface FileLines {
  readonly text: readonly string[]
  readonly code: readonly string[]
}

function fileReader(
  textOf: SourceText,
): (revision: Revision, symbol: IRSymbol) => FileLines | null {
  const read = new Map<string, FileLines | null>()
  return (revision, { source: { file }, language }) => {
    const key = `${revision}:${file}`
    let lines = read.get(key)
    if (lines === undefined) {
      const text = textOf(revision, file)?.split(LINE_BREAK) ?? null
      lines = text === null ? null : { text, code: codeLines(text, language) }
      read.set(key, lines)
    }
    return lines
  }
}

/** What the scan numbers lines by. */
const LINE_BREAK = /\r\n?|\n/

/** The languages whose blocks are their indentation, so that a line moved in or out is an edit. */
const INDENTED_BLOCKS: ReadonlySet<string> = new Set(["py"])

function sameCode(was: readonly CodeLine[], now: readonly CodeLine[]): boolean {
  return was.length === now.length && was.every(({ code }, index) => code === now[index]?.code)
}

function differingLines(
  was: readonly CodeLine[],
  now: readonly CodeLine[],
  indentedBlocks: boolean,
): CodeLine[] {
  if (indentedBlocks) return differingBy(was, now, ({ code }) => code)
  const differing = differingBy(was, now, ({ code }) => code.trim())
  const telling = differing.filter(({ code }) => !isBracketsAlone(code))
  return telling.length > 0 ? telling : differing
}

/** Whether a line only closes or opens what its neighbours hold, which an empty literal does not. */
function isBracketsAlone(code: string): boolean {
  return /^[\s()[\]{};,]*$/.test(code) && !/\(\s*\)|\[\s*\]|\{\s*\}/.test(code)
}

/** Beyond this many pairs of lines the ends the two sides share are all that is set aside. */
const COMPARED_PAIRS_LIMIT = 4_000_000

function differingBy(
  was: readonly CodeLine[],
  now: readonly CodeLine[],
  keyOf: (line: CodeLine) => string,
): CodeLine[] {
  const a = was.map(keyOf)
  const b = now.map(keyOf)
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
  const differing: CodeLine[] = []
  let nextWas = start
  let nextNow = start
  for (const [sharedWas, sharedNow] of [...shared, [a.length - end, b.length - end] as const]) {
    differing.push(...was.slice(nextWas, sharedWas), ...now.slice(nextNow, sharedNow))
    nextWas = sharedWas + 1
    nextNow = sharedNow + 1
  }
  return differing
}
