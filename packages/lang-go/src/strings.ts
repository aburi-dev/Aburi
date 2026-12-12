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
const decoder = new TextDecoder("utf-8")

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
  return decoder.decode(new Uint8Array(bytes))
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
    if (Number.isNaN(codePoint) || codePoint > 0x10ffff) return [...encoder.encode(sequence)]
    return [...encoder.encode(String.fromCodePoint(codePoint))]
  }
  if (head !== undefined && head >= "0" && head <= "7") return [Number.parseInt(body, 8) & 0xff]
  return [...encoder.encode(sequence)]
}

/** A string literal as one spelling of its value, whichever quotes it was written with. */
export function canonicalString(node: Node): string {
  const value = stringValueOf(node)
  return value === null ? node.text : JSON.stringify(value)
}

/** A number as one spelling of its value's literal: lower case, without `_` separators. */
export function canonicalNumber(text: string): string {
  return text.replaceAll("_", "").toLowerCase()
}

export function isStringLiteral(node: Node): boolean {
  return node.type === "interpreted_string_literal" || node.type === "raw_string_literal"
}
