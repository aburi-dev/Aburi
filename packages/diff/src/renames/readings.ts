/**
 * How a name is read where it is written: `member-of-this` after `this.` (`this.items`), `name`
 * as a binding (`items.length`, `count(items)`), `shorthand` as a property it is also the key of
 * (`{ items }`). A key, and a member of anything but `this`, is no reading of a binding.
 */
export type ReadingKind = "member-of-this" | "name" | "shorthand"

export interface Token {
  readonly text: string
  readonly start: number
  readonly end: number
  readonly reading: ReadingKind | null
}

type TokenType = "identifier" | "private" | "punctuator" | "literal"
type Bracket = "(" | "[" | "{" | "${"

interface RawToken {
  readonly type: TokenType
  readonly text: string
  readonly start: number
  readonly end: number
  readonly bracket: Bracket | null
}

const IDENTIFIER_START = /[\p{ID_Start}$_]/u
const IDENTIFIER_PART = /[\p{ID_Continue}$‌‍]/u
const DIGIT = /[0-9]/
const NUMBER_PART = /[0-9A-Za-z_]/
const IDENTIFIER_NAME = /^#?[\p{ID_Start}$_][\p{ID_Continue}$‌‍]*$/u
const OPENING: ReadonlyMap<string, Bracket> = new Map([
  ["(", "("],
  ["[", "["],
  ["{", "{"],
])
const CLOSING: ReadonlyMap<string, Bracket> = new Map([
  [")", "("],
  ["]", "["],
  ["}", "{"],
])
const MEMBER_ACCESS: ReadonlySet<string> = new Set([".", "?."])
const PROPERTY_LIST_START: ReadonlySet<string> = new Set(["{", ","])
const SHORTHAND_END: ReadonlySet<string> = new Set([",", "}", "="])
const KEY_END: ReadonlySet<string> = new Set([":"])
const OPERAND_ENDS: ReadonlySet<string> = new Set([")", "]"])
export const OPERATOR_KEYWORDS: ReadonlySet<string> = new Set([
  "await",
  "case",
  "delete",
  "do",
  "else",
  "in",
  "instanceof",
  "new",
  "of",
  "return",
  "throw",
  "typeof",
  "void",
  "yield",
])
const INCREMENTS: ReadonlySet<string> = new Set(["+", "-"])
const REGEX_FLAG = /[\p{ID_Continue}$]/u

export function isIdentifierName(name: string): boolean {
  return IDENTIFIER_NAME.test(name)
}

/**
 * The tokens of a rule's text, an effect's target or a call's target, each name with how it is
 * read. A string, a template's text and a regular expression are one literal token each, so a
 * name inside one is not read.
 */
export function tokenize(text: string): Token[] {
  const raw = lex(text)
  return raw.map((token, index) => ({
    text: token.text,
    start: token.start,
    end: token.end,
    reading: readingOf(raw, index),
  }))
}

export function substitute(
  text: string,
  tokens: readonly Token[],
  renamed: ReadonlyMap<ReadingKind, ReadonlyMap<string, string>>,
): string {
  let out = ""
  let from = 0
  for (const token of tokens) {
    if (token.reading === null) continue
    const to = renamed.get(token.reading)?.get(token.text)
    if (to === undefined) continue
    out += text.slice(from, token.start) + to
    from = token.end
  }
  return out + text.slice(from)
}

function readingOf(tokens: readonly RawToken[], index: number): ReadingKind | null {
  const token = tokens[index]
  if (token === undefined || (token.type !== "identifier" && token.type !== "private")) return null
  const previous = tokens[index - 1]
  if (previous !== undefined && isPunctuator(previous, MEMBER_ACCESS)) {
    const object = tokens[index - 2]
    const beforeObject = tokens[index - 3]
    const ofThis =
      object?.type === "identifier" &&
      object.text === "this" &&
      (beforeObject === undefined || !isPunctuator(beforeObject, MEMBER_ACCESS))
    return ofThis ? "member-of-this" : null
  }
  if (token.type === "private") return null
  const next = tokens[index + 1]
  if (
    token.bracket === "{" &&
    previous !== undefined &&
    isPunctuator(previous, PROPERTY_LIST_START)
  ) {
    if (next !== undefined && isPunctuator(next, KEY_END)) return null
    if (next === undefined || isPunctuator(next, SHORTHAND_END)) return "shorthand"
  }
  return "name"
}

function isPunctuator(token: RawToken, texts: ReadonlySet<string>): boolean {
  return token.type === "punctuator" && texts.has(token.text)
}

function lex(text: string): RawToken[] {
  const tokens: RawToken[] = []
  const brackets: Bracket[] = []
  const push = (type: TokenType, start: number, end: number): void => {
    tokens.push({
      type,
      text: text.slice(start, end),
      start,
      end,
      bracket: brackets.at(-1) ?? null,
    })
  }
  const templateText = (from: number): number => {
    let at = from
    while (at < text.length) {
      const char = text[at]
      if (char === "\\") at += 2
      else if (char === "`") return at + 1
      else if (char === "$" && text[at + 1] === "{") {
        brackets.push("${")
        return at + 2
      } else at++
    }
    return text.length
  }
  let at = 0
  while (at < text.length) {
    const char = text[at] ?? ""
    const start = at
    if (/\s/.test(char)) {
      at++
    } else if (char === '"' || char === "'") {
      at = quotedEnd(text, at)
      push("literal", start, at)
    } else if (char === "`") {
      at = templateText(at + 1)
      push("literal", start, at)
    } else if (char === "}" && brackets.at(-1) === "${") {
      brackets.pop()
      at = templateText(at + 1)
      push("literal", start, at)
    } else if (startsIdentifier(text, at)) {
      at = identifierEnd(text, at)
      push("identifier", start, at)
    } else if (char === "#" && startsIdentifier(text, at + 1)) {
      at = identifierEnd(text, at + 1)
      push("private", start, at)
    } else if (DIGIT.test(char) || (char === "." && DIGIT.test(text[at + 1] ?? ""))) {
      at = numberEnd(text, at)
      push("literal", start, at)
    } else if (char === "/" && opensRegex(tokens)) {
      at = regexEnd(text, at)
      push("literal", start, at)
    } else if (text.startsWith("...", at)) {
      at += 3
      push("punctuator", start, at)
    } else if (text.startsWith("?.", at) && !DIGIT.test(text[at + 2] ?? "")) {
      at += 2
      push("punctuator", start, at)
    } else {
      at++
      push("punctuator", start, at)
      const opening = OPENING.get(char)
      const closed = CLOSING.get(char)
      if (opening !== undefined) brackets.push(opening)
      else if (closed !== undefined && brackets.at(-1) === closed) brackets.pop()
    }
  }
  return tokens
}

// A `/` after an operand divides, and opens a regular expression anywhere else: after an operator,
// an opening bracket, a keyword that takes an operand, or a `}` closing a block. Misreading a
// regular expression as code would rewrite a name inside it, so a doubt reads it as one.
function opensRegex(tokens: readonly RawToken[]): boolean {
  const previous = tokens.at(-1)
  if (previous === undefined) return true
  switch (previous.type) {
    case "literal":
    case "private":
      return false
    case "identifier":
      return OPERATOR_KEYWORDS.has(previous.text)
    case "punctuator":
      return !OPERAND_ENDS.has(previous.text) && !endsPostfixStep(tokens)
  }
}

// A prefix `++` or `--` is followed by its operand, so one right before a `/` is postfix.
function endsPostfixStep(tokens: readonly RawToken[]): boolean {
  const last = tokens.at(-1)
  const before = tokens.at(-2)
  return (
    last !== undefined &&
    before !== undefined &&
    INCREMENTS.has(last.text) &&
    before.text === last.text &&
    before.end === last.start
  )
}

// A `/` inside a class (`[/]`) is the class's, not the end.
export function regexEnd(text: string, open: number): number {
  let at = open + 1
  let inClass = false
  while (at < text.length) {
    const char = text[at]
    if (char === "\\") {
      at += 2
      continue
    }
    at++
    if (char === "[") inClass = true
    else if (char === "]") inClass = false
    else if (char === "/" && !inClass) break
  }
  while (at < text.length && REGEX_FLAG.test(text[at] ?? "")) at++
  return Math.min(at, text.length)
}

export function quotedEnd(text: string, open: number): number {
  const quote = text[open]
  let at = open + 1
  while (at < text.length) {
    const char = text[at]
    if (char === "\\") at += 2
    else if (char === quote) return at + 1
    else at++
  }
  return text.length
}

function startsIdentifier(text: string, at: number): boolean {
  const point = text.codePointAt(at)
  return point !== undefined && IDENTIFIER_START.test(String.fromCodePoint(point))
}

function identifierEnd(text: string, from: number): number {
  let at = from
  while (at < text.length) {
    const point = text.codePointAt(at)
    if (point === undefined) break
    const char = String.fromCodePoint(point)
    if (!IDENTIFIER_PART.test(char)) break
    at += char.length
  }
  return at
}

function numberEnd(text: string, from: number): number {
  let at = from
  while (at < text.length) {
    const char = text[at] ?? ""
    if (NUMBER_PART.test(char) || (char === "." && DIGIT.test(text[at + 1] ?? ""))) at++
    else break
  }
  return at
}
