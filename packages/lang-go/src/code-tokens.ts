/** A word, a bracket or a `.` of Go source, wherever it is code rather than a comment or a literal. */
export interface CodeToken {
  readonly text: string
  readonly start: number
  readonly end: number
  /** For a bracket that is closed, the index among the tokens of the one that closes it. */
  readonly closedBy: number | null
}

export function codeTokens(source: string): CodeToken[] {
  const tokens: (CodeToken & { closedBy: number | null })[] = []
  const unclosed = { "(": [] as number[], "[": [] as number[], "{": [] as number[] }
  for (const { 0: text, 1: code, index: start } of source.matchAll(LEXEME)) {
    if (code === undefined) continue
    if (isOpener(text)) unclosed[text].push(tokens.length)
    const opener = OPENER_OF.get(text)
    const opened = opener === undefined ? undefined : tokens[unclosed[opener].pop() ?? -1]
    if (opened !== undefined) opened.closedBy = tokens.length
    tokens.push({ text, start, end: start + text.length, closedBy: null })
  }
  return tokens
}

type Opener = "(" | "[" | "{"

const OPENER_OF: ReadonlyMap<string, Opener> = new Map([
  [")", "("],
  ["]", "["],
  ["}", "{"],
])

function isOpener(text: string): text is Opener {
  return text === "(" || text === "[" || text === "{"
}

// What is no code comes first, so that a quote or a bracket in it is not read as one.
const LEXEME = new RegExp(
  [
    String.raw`\/\/[^\n]*`,
    String.raw`\/\*[\s\S]*?(?:\*\/|$)`,
    String.raw`"(?:[^"\\\n]+|\\.)*"?`,
    String.raw`'(?:[^'\\\n]+|\\.)*'?`,
    "`[^`]*`?",
    String.raw`([\p{L}_][\p{L}\p{Nd}_]*|[.()[\]{}])`,
  ].join("|"),
  "gu",
)
