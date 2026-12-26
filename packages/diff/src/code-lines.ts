import type { LanguageId } from "@aburi/types"
import { OPERATOR_KEYWORDS, quotedEnd, regexEnd } from "./renames/readings"

interface Lexis {
  readonly lineComment: string
  readonly blockComments: boolean
  /** What a backtick opens, which may hold line breaks. */
  readonly backtick: "template" | "raw" | null
  readonly tripleQuotes: boolean
  readonly regularExpressions: boolean
}

const SCRIPT: Lexis = {
  lineComment: "//",
  blockComments: true,
  backtick: "template",
  tripleQuotes: false,
  regularExpressions: true,
}

const LEXIS: ReadonlyMap<string, Lexis> = new Map([
  ["ts", SCRIPT],
  ["js", SCRIPT],
  ["go", { ...SCRIPT, backtick: "raw", regularExpressions: false }],
  ["rs", { ...SCRIPT, backtick: null, regularExpressions: false }],
  [
    "py",
    {
      lineComment: "#",
      blockComments: false,
      backtick: null,
      tripleQuotes: true,
      regularExpressions: false,
    },
  ],
])

/** What is open where a line ends: a comment, a text that runs on, or code inside a template. */
type Open =
  | { readonly kind: "comment" }
  | { readonly kind: "text"; readonly end: string; readonly escapes: boolean }
  | { readonly kind: "substitution"; braces: number }

/**
 * `lines` less their comments, which no fingerprint reads: a line of nothing else is left blank.
 * They come back as they are where the language is not known, or where something is still open at
 * the end, so that a misread comment never hides code.
 */
export function codeLines(lines: readonly string[], language: LanguageId): readonly string[] {
  const lexis = LEXIS.get(language)
  if (lexis === undefined) return lines
  const reader = new CodeReader(lexis)
  const code = lines.map((line) => reader.codeOf(line))
  return reader.closed ? code : lines
}

/** Code none of whose characters opens or closes anything. */
const PLAIN = /[^"'`/{}#]+/y
/** Longer than any keyword an expression can follow. */
const TAIL_LENGTH = 16

class CodeReader {
  readonly #lexis: Lexis
  readonly #open: Open[] = []
  /** The end of the code read so far, which says what a `/` after it means. */
  #tail = ""

  constructor(lexis: Lexis) {
    this.#lexis = lexis
  }

  get closed(): boolean {
    return this.#open.length === 0
  }

  codeOf(line: string): string {
    let code = ""
    let at = 0
    while (at < line.length) {
      const open = this.#open.at(-1)
      const read =
        open?.kind === "comment" || open?.kind === "text"
          ? this.#closeWithin(line, at, open)
          : this.#readCode(line, at)
      if (read === null) break
      if (!read.comment) {
        const piece = line.slice(at, read.at)
        code += piece
        const end = piece.slice(-TAIL_LENGTH)
        this.#tail = `${this.#tail}${end.trim() === "" ? " " : end}`.slice(-TAIL_LENGTH)
      }
      at = read.at
    }
    this.#tail = `${this.#tail.trimEnd()} `
    return code.trimEnd()
  }

  /** Reads on through an open comment or text, to its end or the line's. */
  #closeWithin(line: string, from: number, open: Exclude<Open, { kind: "substitution" }>): Read {
    if (open.kind === "comment") {
      const end = line.indexOf("*/", from)
      if (end < 0) return { at: line.length, comment: true }
      this.#open.pop()
      return { at: end + 2, comment: true }
    }
    let at = from
    while (at < line.length) {
      if (open.escapes && line[at] === "\\") at += 2
      else if (line.startsWith(open.end, at)) {
        this.#open.pop()
        return { at: at + open.end.length, comment: false }
      } else if (open.end === "`" && open.escapes && line.startsWith("${", at)) {
        this.#open.push({ kind: "substitution", braces: 0 })
        return { at: at + 2, comment: false }
      } else at++
    }
    return { at: line.length, comment: false }
  }

  /** Reads one piece of code, a quoted text whole; null at a comment that runs to the line's end. */
  #readCode(line: string, at: number): Read | null {
    PLAIN.lastIndex = at
    if (PLAIN.test(line)) return { at: PLAIN.lastIndex, comment: false }

    const { lineComment, blockComments, backtick, tripleQuotes, regularExpressions } = this.#lexis
    const char = line[at] ?? ""
    // `https://` in the text of an element is no comment.
    if (line.startsWith(lineComment, at) && !(lineComment === "//" && line[at - 1] === ":")) {
      return null
    }
    if (blockComments && line.startsWith("/*", at)) {
      this.#open.push({ kind: "comment" })
      return { at: at + 2, comment: true }
    }
    if (tripleQuotes && (line.startsWith('"""', at) || line.startsWith("'''", at))) {
      this.#open.push({ kind: "text", end: line.slice(at, at + 3), escapes: true })
      return { at: at + 3, comment: false }
    }
    if (backtick !== null && char === "`") {
      this.#open.push({ kind: "text", end: "`", escapes: backtick === "template" })
      return { at: at + 1, comment: false }
    }
    if (char === '"' || char === "'") return { at: quotedEnd(line, at), comment: false }
    if (regularExpressions && char === "/" && startsExpression(this.#tail)) {
      return { at: regexEnd(line, at), comment: false }
    }
    const within = this.#open.at(-1)
    if (within?.kind === "substitution") {
      if (char === "{") within.braces++
      else if (char === "}" && within.braces-- === 0) this.#open.pop()
    }
    return { at: at + 1, comment: false }
  }
}

/** How far a step read, and whether what it read is a comment's. */
interface Read {
  readonly at: number
  readonly comment: boolean
}

/** Whether a `/` after `code` opens a regular expression rather than divides. */
function startsExpression(code: string): boolean {
  const written = code.trimEnd()
  const word = /[\p{ID_Continue}$]+$/u.exec(written)?.[0]
  if (word !== undefined) return OPERATOR_KEYWORDS.has(word)
  return !/[)\]}"'`]$/.test(written)
}
