/** A construct a run of JavaScript can leave open at its end, by what opens it. */
export type Opener = "{" | "(" | "[" | "${" | "`" | "'" | '"' | "/" | "/*" | "//"

export interface OpenConstruct {
  readonly opener: Opener
  /** Where its opener is written, as a code-unit offset. */
  readonly offset: number
}

const CLOSERS: Readonly<Record<Opener, string>> = {
  "{": "}",
  "(": ")",
  "[": "]",
  "${": "}",
  "`": "`",
  "'": "'",
  '"': '"',
  "/": "/",
  "/*": "*/",
  // A line separator ends a line comment without starting a line of the file.
  "//": "\u2028",
}

/** The text that closes what `open` leaves open, innermost first. */
export function closersOf(open: readonly OpenConstruct[]): string {
  return open
    .map((construct) => CLOSERS[construct.opener])
    .reverse()
    .join("")
}

/**
 * Just past the `}` that closes the `{` at `open`, reading what is written from `code` on as
 * JavaScript: past the strings, templates, comments and regular expressions in it. Null where the
 * source ends first.
 */
export function expressionEnd(
  source: string,
  open: number,
  code: number = open + 1,
): number | null {
  return lex(source, [{ opener: "{", offset: open }], code, source.length).closedAt
}

/** What the code from `from` to `to` leaves open at `to`, outermost first. */
export function codeLeftOpen(source: string, from: number, to: number): OpenConstruct[] {
  return lex(source, [], from, to).open
}

// After these a `/` starts a regular expression, as after an operator or an opening bracket.
const REGEX_AFTER_WORDS: ReadonlySet<string> = new Set([
  ...["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw"],
  ...["case", "do", "else", "yield", "await"],
])

const IDENTIFIER = /[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/uy
const NUMBER = /\.?\d[\w.]*/y
const REGEX_FLAGS = /[\p{ID_Continue}$]*/uy
const LINE_BREAK = /[\n\r\u2028\u2029]/g

interface Lexed {
  readonly closedAt: number | null
  readonly open: OpenConstruct[]
}

// With constructs open at the start, the code is read until it closes them.
function lex(source: string, opened: readonly OpenConstruct[], from: number, to: number): Lexed {
  const open = [...opened]
  const untilClosed = open.length > 0
  const ranOut = (opener: Opener, offset: number): Lexed => ({
    closedAt: null,
    open: [...open, { opener, offset }],
  })
  let regexAllowed = true
  let at = from
  while (at < to) {
    const char = source[at] ?? ""
    if (open.at(-1)?.opener === "`") {
      if (char === "\\") {
        at += 2
      } else if (char === "`") {
        open.pop()
        at += 1
        regexAllowed = false
      } else if (char === "$" && source[at + 1] === "{") {
        open.push({ opener: "${", offset: at })
        at += 2
        regexAllowed = true
      } else {
        at += 1
      }
      continue
    }
    if (/\s/.test(char)) {
      at += 1
    } else if (char === "/" && source[at + 1] === "/") {
      const end = lineBreakAt(source, at)
      if (end === -1 || end >= to) return ranOut("//", at)
      at = end
    } else if (char === "/" && source[at + 1] === "*") {
      const close = source.indexOf("*/", at + 2)
      if (close === -1 || close + 2 > to) return ranOut("/*", at)
      at = close + 2
    } else if (char === "/" && regexAllowed) {
      const end = regexEnd(source, at, to)
      if (end === null) return ranOut("/", at)
      at = end
      regexAllowed = false
    } else if (char === '"' || char === "'") {
      const end = stringEnd(source, at, to)
      if (end === null) return ranOut(char, at)
      at = end
      regexAllowed = false
    } else if (char === "`") {
      open.push({ opener: "`", offset: at })
      at += 1
    } else if (char === "{" || char === "(" || char === "[") {
      open.push({ opener: char, offset: at })
      at += 1
      regexAllowed = true
    } else if (char === "}" || char === ")" || char === "]") {
      at += 1
      regexAllowed = false
      if (open.pop() !== undefined && untilClosed && open.length === 0) {
        return { closedAt: at, open }
      }
    } else if ((char === "+" || char === "-") && source[at + 1] === char) {
      at += 2
    } else {
      const word = matchAt(IDENTIFIER, source, at)
      const number = word === null ? matchAt(NUMBER, source, at) : null
      if (word !== null) {
        at += word.length
        regexAllowed = REGEX_AFTER_WORDS.has(word)
      } else if (number !== null) {
        at += number.length
        regexAllowed = false
      } else {
        at += 1
        regexAllowed = true
      }
    }
  }
  return { closedAt: null, open }
}

function matchAt(pattern: RegExp, source: string, at: number): string | null {
  pattern.lastIndex = at
  return pattern.exec(source)?.[0] ?? null
}

function lineBreakAt(source: string, from: number): number {
  LINE_BREAK.lastIndex = from
  return LINE_BREAK.exec(source)?.index ?? -1
}

// A string or a regular expression a line break interrupts is a syntax error, and ends there.
function stringEnd(source: string, from: number, to: number): number | null {
  const quote = source[from]
  let at = from + 1
  while (at < to) {
    const char = source[at]
    if (char === "\\") at += 2
    else if (char === quote) return at + 1
    else if (char === "\n" || char === "\r") return at
    else at += 1
  }
  return null
}

function regexEnd(source: string, from: number, to: number): number | null {
  let inClass = false
  let at = from + 1
  while (at < to) {
    const char = source[at]
    if (char === "\\") {
      at += 2
    } else if (char === "\n" || char === "\r") {
      return at
    } else if (char === "[") {
      inClass = true
      at += 1
    } else if (char === "]") {
      inClass = false
      at += 1
    } else if (char === "/" && !inClass) {
      return at + 1 + (matchAt(REGEX_FLAGS, source, at + 1)?.length ?? 0)
    } else {
      at += 1
    }
  }
  return null
}
