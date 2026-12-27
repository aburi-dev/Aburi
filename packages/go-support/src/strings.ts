import { isOverLines, quotedText, shortOrLongEscape } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

const SIMPLE_ESCAPES: Readonly<Record<string, number>> = {
  a: 0x07,
  b: 0x08,
  f: 0x0c,
  n: 0x0a,
  r: 0x0d,
  t: 0x09,
  v: 0x0b,
  "\\": 0x5c,
  "'": 0x27,
  '"': 0x22,
}

const encoder = new TextEncoder()
const decoder = new TextDecoder("utf-8", { ignoreBOM: true })

/**
 * The value a string literal holds: an interpreted string's escapes decoded, a raw string's text
 * without the carriage returns Go discards from it. Null for any other node.
 */
export function stringValueOf(node: Node): string | null {
  if (node.type === "raw_string_literal") return rawContent(node).replaceAll("\r", "")
  if (node.type !== "interpreted_string_literal") return null
  const bytes: number[] = []
  for (const child of node.children) {
    if (child === null) continue
    if (child.type === "interpreted_string_literal_content") {
      bytes.push(...encoder.encode(child.text))
    } else if (child.type === "escape_sequence") {
      bytes.push(...escapedBytes(child.text))
    }
  }
  return decodeBytes(new Uint8Array(bytes))
}

// A Go string holds bytes. One that starts no UTF-8 sequence reads as the lone surrogate
// U+DC00 + byte, as Python's surrogateescape spells it: no text decodes to one, so strings that
// differ in such a byte differ in value.
function decodeBytes(bytes: Uint8Array): string {
  let text = ""
  let run = 0
  let at = 0
  while (at < bytes.length) {
    const length = sequenceLength(bytes, at)
    if (length > 0) {
      at += length
      continue
    }
    text += decoder.decode(bytes.subarray(run, at)) + String.fromCharCode(0xdc00 + (bytes[at] ?? 0))
    at += 1
    run = at
  }
  return text + decoder.decode(bytes.subarray(run))
}

// Each lead byte of a multi-byte UTF-8 sequence: the sequence's length and the range its second
// byte takes, which rules out overlong forms, surrogates and code points past U+10FFFF.
const LEAD_BYTES: readonly (readonly [
  first: number,
  last: number,
  length: number,
  low: number,
  high: number,
])[] = [
  [0xc2, 0xdf, 2, 0x80, 0xbf],
  [0xe0, 0xe0, 3, 0xa0, 0xbf],
  [0xe1, 0xec, 3, 0x80, 0xbf],
  [0xed, 0xed, 3, 0x80, 0x9f],
  [0xee, 0xef, 3, 0x80, 0xbf],
  [0xf0, 0xf0, 4, 0x90, 0xbf],
  [0xf1, 0xf3, 4, 0x80, 0xbf],
  [0xf4, 0xf4, 4, 0x80, 0x8f],
]

function sequenceLength(bytes: Uint8Array, at: number): number {
  const lead = bytes[at] ?? 0
  if (lead < 0x80) return 1
  const row = LEAD_BYTES.find(([first, last]) => lead >= first && lead <= last)
  if (row === undefined) return 0
  const [, , length, low, high] = row
  for (let offset = 1; offset < length; offset += 1) {
    const byte = bytes[at + offset]
    const [min, max] = offset === 1 ? [low, high] : [0x80, 0xbf]
    if (byte === undefined || byte < min || byte > max) return 0
  }
  return length
}

function rawContent(node: Node): string {
  const text = node.text
  return text.length >= 2 ? text.slice(1, -1) : ""
}

// `\xhh` and `\ooo` write one byte each, `\u` and `\U` a code point's UTF-8 encoding.
function escapedBytes(sequence: string): readonly number[] {
  const body = sequence.slice(1)
  const simple = SIMPLE_ESCAPES[body]
  if (simple !== undefined) return [simple]
  const head = body[0]
  if (head === "x") return [Number.parseInt(body.slice(1), 16)]
  if (head === "u" || head === "U") {
    const codePoint = Number.parseInt(body.slice(1), 16)
    const surrogate = codePoint >= 0xd800 && codePoint <= 0xdfff
    if (Number.isNaN(codePoint) || codePoint > 0x10ffff || surrogate) {
      return [...encoder.encode(sequence)]
    }
    return [...encoder.encode(String.fromCodePoint(codePoint))]
  }
  if (head !== undefined && head >= "0" && head <= "7") return [Number.parseInt(body, 8) & 0xff]
  return [...encoder.encode(sequence)]
}

/** A string literal as one spelling of its value, whichever quotes it was written with. */
export function canonicalString(node: Node): string {
  const value = stringValueOf(node)
  return value === null ? node.text : quotedText(value, shortOrLongEscape, isOverLines(node))
}

/** A number as one spelling of its value's literal: lower case, without `_` separators. */
export function canonicalNumber(text: string): string {
  return text.replaceAll("_", "").toLowerCase()
}

export function isStringLiteral(node: Node): boolean {
  return node.type === "interpreted_string_literal" || node.type === "raw_string_literal"
}
