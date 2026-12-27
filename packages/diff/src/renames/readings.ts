/**
 * How a name is read where it is written: `member-of-this` off the value a method is called on
 * (`this.items`), `called-member` where what is read off anything is called (`repo.find(id)`,
 * `Repo::open(path)`), `name` as a binding (`items.length`, `count(items)`), `shorthand` as a
 * property it is also the key of (`{ items }`).
 */
export type ReadingKind = "member-of-this" | "called-member" | "name" | "shorthand"

export interface Token {
  readonly text: string
  readonly start: number
  readonly end: number
  /** Every way the name is read, both for `this.load()`; none for a key or any other member. */
  readonly readings: readonly ReadingKind[]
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
const PATH_SEPARATOR = "::"
const VALUE_ACCESS: ReadonlySet<string> = new Set([".", "?."])
const MEMBER_ACCESS: ReadonlySet<string> = new Set([...VALUE_ACCESS, PATH_SEPARATOR])
const BEFORE_ARGUMENTS: ReadonlySet<string> = new Set(["?.", PATH_SEPARATOR])
const TYPE_ARGUMENTS: ReadonlyMap<string, string> = new Map([
  ["<", ">"],
  ["[", "]"],
])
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

/** The name a body reads the value it is called on by, where its signature declares no other. */
export const THIS = "this"

/**
 * The tokens of a rule's text, an effect's target or a call's target, each name with how it is
 * read in a body that names the value it is called on `receiver`. A string, a template's text and a
 * regular expression are one literal token each, so a name inside one is not read.
 */
export function tokenize(text: string, receiver: string = THIS): Token[] {
  const raw = lex(text)
  return raw.map((token, index) => ({
    text: token.text,
    start: token.start,
    end: token.end,
    readings: readingsOf(raw, index, receiver),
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
    const to = renamedTo(token, renamed)
    if (to === undefined) continue
    out += text.slice(from, token.start) + to
    from = token.end
  }
  return out + text.slice(from)
}

function renamedTo(
  token: Token,
  renamed: ReadonlyMap<ReadingKind, ReadonlyMap<string, string>>,
): string | undefined {
  for (const reading of token.readings) {
    const to = renamed.get(reading)?.get(token.text)
    if (to !== undefined) return to
  }
  return undefined
}

function readingsOf(
  tokens: readonly RawToken[],
  index: number,
  receiver: string,
): readonly ReadingKind[] {
  const token = tokens[index]
  if (token === undefined || (token.type !== "identifier" && token.type !== "private")) return []
  const previous = tokens[index - 1]
  if (previous !== undefined && isPunctuator(previous, MEMBER_ACCESS)) {
    return [
      ...(isReadOff(tokens, index, receiver) ? (["member-of-this"] as const) : []),
      ...(isCalled(tokens, index) ? (["called-member"] as const) : []),
    ]
  }
  if (token.type === "private") return []
  const next = tokens[index + 1]
  if (
    token.bracket === "{" &&
    previous !== undefined &&
    isPunctuator(previous, PROPERTY_LIST_START)
  ) {
    if (next !== undefined && isPunctuator(next, KEY_END)) return []
    if (next === undefined || isPunctuator(next, SHORTHAND_END)) return ["shorthand"]
  }
  return ["name"]
}

/** Whether the member at `index` is read off the value `receiver` names, not off a member of it. */
function isReadOff(tokens: readonly RawToken[], index: number, receiver: string): boolean {
  const access = tokens[index - 1]
  const object = tokens[index - 2]
  const beforeObject = tokens[index - 3]
  return (
    access !== undefined &&
    isPunctuator(access, VALUE_ACCESS) &&
    object?.type === "identifier" &&
    object.text === receiver &&
    (beforeObject === undefined || !isPunctuator(beforeObject, MEMBER_ACCESS))
  )
}

/** Whether the name at `index` is called: `f(x)`, `f?.(x)`, `f<T>(x)`, `f::<T>(x)`, `f[T](x)`. */
function isCalled(tokens: readonly RawToken[], index: number): boolean {
  const next = tokens[index + 1]
  const from = next !== undefined && isPunctuator(next, BEFORE_ARGUMENTS) ? index + 2 : index + 1
  const token = tokens[pastTypeArguments(tokens, from)]
  return token?.type === "punctuator" && token.text === "("
}

/** Where the type arguments opening at `from` end, or `from` where none open there. */
function pastTypeArguments(tokens: readonly RawToken[], from: number): number {
  const open = tokens[from]
  const close = open?.type === "punctuator" ? TYPE_ARGUMENTS.get(open.text) : undefined
  if (open === undefined || close === undefined) return from
  let depth = 0
  for (let at = from; at < tokens.length; at++) {
    const token = tokens[at]
    if (token?.type !== "punctuator") continue
    if (token.text === open.text) depth++
    else if (token.text === close && --depth === 0) return at + 1
  }
  return tokens.length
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
    } else if (
      text.startsWith(PATH_SEPARATOR, at) ||
      (text.startsWith("?.", at) && !DIGIT.test(text[at + 2] ?? ""))
    ) {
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
