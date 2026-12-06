import { decodeEscapeSequence } from "@aburi/core"

/**
 * An expression as the language plugin records it on one line (a decorator's argument, a
 * parameter's decorator or type) or as its source writes it, read as far as a container's
 * configuration needs: names, strings, calls of a name, arrows, objects and arrays. Anything else
 * is `other`.
 */
export type WrittenValue =
  | { readonly kind: "name"; readonly path: string }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "call"; readonly callee: string; readonly args: readonly WrittenValue[] }
  | { readonly kind: "arrow"; readonly body: WrittenValue }
  | { readonly kind: "object"; readonly entries: readonly WrittenEntry[] }
  | { readonly kind: "array"; readonly elements: readonly WrittenValue[] }
  | { readonly kind: "spread"; readonly argument: WrittenValue }
  | { readonly kind: "other" }

/** A property by its key, or `key: null` for a spread, a method or a computed key. */
export type WrittenEntry =
  | { readonly key: string; readonly value: WrittenValue }
  | { readonly key: null }

export function readWrittenValue(text: string): WrittenValue {
  const reader = new Reader(tokenize(text))
  const value = reader.value()
  return reader.done() ? value : OTHER
}

/** Each property's value by its key, the last one written winning as it does in JavaScript. */
export function propertiesOf(entries: readonly WrittenEntry[]): ReadonlyMap<string, WrittenValue> {
  const properties = new Map<string, WrittenValue>()
  for (const entry of entries) if (entry.key !== null) properties.set(entry.key, entry.value)
  return properties
}

const OTHER: WrittenValue = { kind: "other" }

type Token =
  | { readonly kind: "name"; readonly text: string }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "punct"; readonly text: string }
  | { readonly kind: "other" }

const OPENERS: ReadonlyMap<string, string> = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
])
const CLOSERS: ReadonlySet<string> = new Set(OPENERS.values())

const NAME_START = /[\p{ID_Start}$_]/u
const NAME_PART = /[\p{ID_Continue}$‌‍]/u
const ESCAPE = /^\\(?:u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r\n|[\s\S])/
const PUNCTUATORS = ["...", "=>", "?."]

function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  let at = 0
  while (at < text.length) {
    const char = text.charAt(at)
    if (/\s/u.test(char)) {
      at += 1
    } else if (text.startsWith("//", at)) {
      const end = text.indexOf("\n", at)
      at = end < 0 ? text.length : end + 1
    } else if (text.startsWith("/*", at)) {
      const end = text.indexOf("*/", at + 2)
      at = end < 0 ? text.length : end + 2
    } else if (char === '"' || char === "'") {
      const read = readQuoted(text, at)
      tokens.push(read.token)
      at = read.end
    } else if (char === "`") {
      const read = readTemplate(text, at)
      tokens.push(read.token)
      at = read.end
    } else if (NAME_START.test(String.fromCodePoint(text.codePointAt(at) ?? 0))) {
      let end = at + String.fromCodePoint(text.codePointAt(at) ?? 0).length
      while (end < text.length) {
        const part = String.fromCodePoint(text.codePointAt(end) ?? 0)
        if (!NAME_PART.test(part)) break
        end += part.length
      }
      tokens.push({ kind: "name", text: text.slice(at, end) })
      at = end
    } else {
      const punctuator = PUNCTUATORS.find((candidate) => text.startsWith(candidate, at)) ?? char
      tokens.push({ kind: "punct", text: punctuator })
      at += punctuator.length
    }
  }
  return tokens
}

function readQuoted(text: string, start: number): { token: Token; end: number } {
  const quote = text.charAt(start)
  let value = ""
  let at = start + 1
  while (at < text.length) {
    const char = text.charAt(at)
    if (char === quote) return { token: { kind: "string", value }, end: at + 1 }
    if (char === "\\") {
      const sequence = escapeAt(text, at)
      value += decodeEscapeSequence(sequence)
      at += sequence.length
      continue
    }
    value += char
    at += 1
  }
  return { token: { kind: "other" }, end: at }
}

function escapeAt(text: string, at: number): string {
  return ESCAPE.exec(text.slice(at))?.[0] ?? text.charAt(at)
}

// A template's text is a string until it substitutes a value, whose spelling is then the value's.
function readTemplate(text: string, start: number): { token: Token; end: number } {
  let value = ""
  let substitutes = false
  let at = start + 1
  while (at < text.length) {
    const char = text.charAt(at)
    if (char === "`") {
      return { token: substitutes ? { kind: "other" } : { kind: "string", value }, end: at + 1 }
    }
    if (char === "\\") {
      const sequence = escapeAt(text, at)
      value += decodeEscapeSequence(sequence)
      at += sequence.length
    } else if (text.startsWith("${", at)) {
      substitutes = true
      at = substitutionEnd(text, at + 2)
    } else {
      value += char
      at += 1
    }
  }
  return { token: { kind: "other" }, end: at }
}

function substitutionEnd(text: string, start: number): number {
  let depth = 0
  let at = start
  while (at < text.length) {
    const char = text.charAt(at)
    if (char === '"' || char === "'") at = readQuoted(text, at).end
    else if (char === "`") at = readTemplate(text, at).end
    else if (char === "{") {
      depth += 1
      at += 1
    } else if (char === "}") {
      if (depth === 0) return at + 1
      depth -= 1
      at += 1
    } else at += 1
  }
  return at
}

class Reader {
  readonly #tokens: readonly Token[]
  #at = 0

  constructor(tokens: readonly Token[]) {
    this.#tokens = tokens
  }

  done(): boolean {
    return this.#at >= this.#tokens.length
  }

  value(): WrittenValue {
    const read = this.#primary()
    if (this.#atEnd()) return read
    this.#skipToEnd()
    return OTHER
  }

  #primary(): WrittenValue {
    const token = this.#tokens[this.#at]
    if (token === undefined) return OTHER
    if (token.kind === "string") {
      this.#at += 1
      return { kind: "string", value: token.value }
    }
    if (token.kind === "name") {
      if (this.#isPunct(this.#at + 1, "=>")) return this.#arrow()
      return this.#nameOrCall()
    }
    if (token.kind !== "punct") return this.#skipped()
    switch (token.text) {
      case "{":
        return this.#object()
      case "[":
        return this.#array()
      case "(":
        return this.#isPunct(this.#matching(this.#at) + 1, "=>") ? this.#arrow() : this.#grouped()
      default:
        return this.#skipped()
    }
  }

  #nameOrCall(): WrittenValue {
    const segments = [this.#name()]
    while (this.#isPunct(this.#at, ".") && this.#tokens[this.#at + 1]?.kind === "name") {
      this.#at += 1
      segments.push(this.#name())
    }
    const path = segments.join(".")
    if (!this.#isPunct(this.#at, "(")) return { kind: "name", path }
    this.#at += 1
    const args = this.#list(")")
    return args === null ? OTHER : { kind: "call", callee: path, args }
  }

  #name(): string {
    const token = this.#tokens[this.#at]
    this.#at += 1
    return token?.kind === "name" ? token.text : ""
  }

  // The parameters say nothing of what the arrow gives back; a block body names no one value.
  #arrow(): WrittenValue {
    if (this.#isPunct(this.#at, "(")) this.#at = this.#matching(this.#at) + 1
    else this.#at += 1
    this.#at += 1
    if (this.#isPunct(this.#at, "{")) {
      this.#at = this.#matching(this.#at) + 1
      return { kind: "arrow", body: OTHER }
    }
    return { kind: "arrow", body: this.value() }
  }

  #grouped(): WrittenValue {
    this.#at += 1
    const inner = this.value()
    if (!this.#isPunct(this.#at, ")")) return OTHER
    this.#at += 1
    return inner
  }

  #object(): WrittenValue {
    this.#at += 1
    const entries: WrittenEntry[] = []
    while (!this.done() && !this.#isPunct(this.#at, "}")) {
      entries.push(this.#entry())
      if (this.#isPunct(this.#at, ",")) this.#at += 1
      else if (!this.#isPunct(this.#at, "}")) return this.#unclosed("}")
    }
    if (this.done()) return OTHER
    this.#at += 1
    return { kind: "object", entries }
  }

  #entry(): WrittenEntry {
    const token = this.#tokens[this.#at]
    const key = token?.kind === "name" ? token.text : token?.kind === "string" ? token.value : null
    const next = this.#tokens[this.#at + 1]
    if (key !== null && next?.kind === "punct" && next.text === ":") {
      this.#at += 2
      return { key, value: this.value() }
    }
    if (token?.kind === "name" && (next === undefined || this.#isPunct(this.#at + 1, ",", "}"))) {
      this.#at += 1
      return { key: token.text, value: { kind: "name", path: token.text } }
    }
    this.#skipToEnd()
    return { key: null }
  }

  #array(): WrittenValue {
    this.#at += 1
    const elements = this.#list("]")
    return elements === null ? OTHER : { kind: "array", elements }
  }

  #list(closer: string): WrittenValue[] | null {
    const elements: WrittenValue[] = []
    while (!this.done() && !this.#isPunct(this.#at, closer)) {
      if (this.#isPunct(this.#at, "...")) {
        this.#at += 1
        elements.push({ kind: "spread", argument: this.value() })
      } else if (this.#isPunct(this.#at, ",")) {
        elements.push(OTHER)
      } else {
        elements.push(this.value())
      }
      if (this.#isPunct(this.#at, ",")) this.#at += 1
      else if (!this.#isPunct(this.#at, closer)) {
        this.#unclosed(closer)
        return null
      }
    }
    if (this.done()) return null
    this.#at += 1
    return elements
  }

  #unclosed(closer: string): WrittenValue {
    while (!this.done() && !this.#isPunct(this.#at, closer)) this.#at += 1
    this.#at += 1
    return OTHER
  }

  #skipped(): WrittenValue {
    this.#skipToEnd()
    return OTHER
  }

  // To the `,` or the closing bracket that ends the value, past every bracket it opens.
  #skipToEnd(): void {
    while (!this.#atEnd()) {
      const token = this.#tokens[this.#at]
      this.#at =
        token?.kind === "punct" && OPENERS.has(token.text)
          ? this.#matching(this.#at) + 1
          : this.#at + 1
    }
  }

  #atEnd(): boolean {
    const token = this.#tokens[this.#at]
    return (
      token === undefined ||
      (token.kind === "punct" && (token.text === "," || CLOSERS.has(token.text)))
    )
  }

  // The index of the bracket that closes the one at `open`, or the last token where none does.
  #matching(open: number): number {
    let depth = 0
    for (let at = open; at < this.#tokens.length; at += 1) {
      const token = this.#tokens[at]
      if (token?.kind !== "punct") continue
      if (OPENERS.has(token.text)) depth += 1
      else if (CLOSERS.has(token.text)) {
        depth -= 1
        if (depth === 0) return at
      }
    }
    return this.#tokens.length - 1
  }

  #isPunct(at: number, ...texts: readonly string[]): boolean {
    const token = this.#tokens[at]
    return token?.kind === "punct" && texts.includes(token.text)
  }
}
