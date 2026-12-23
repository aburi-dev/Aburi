import { isOverLines, quotedBytes, quotedText } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  n: "\n",
  r: "\r",
  t: "\t",
  "\\": "\\",
  "0": "\0",
  "'": "'",
  '"': '"',
}

/**
 * The value a string literal holds: escapes decoded, a line continuation's break and the
 * indentation after it left out, and a raw string's text as written. Null for any other node.
 */
export function stringValueOf(node: Node): string | null {
  if (node.type === "raw_string_literal") {
    const content = node.children.find((child) => child?.type === "string_content")
    return (content?.text ?? "").replaceAll("\r\n", "\n")
  }
  if (node.type !== "string_literal") return null
  let value = ""
  let continued = false
  for (const child of node.children) {
    if (child === null) continue
    if (child.type === "string_content") {
      const text = child.text.replaceAll("\r\n", "\n")
      value += continued ? text.replace(/^\s+/, "") : text
      continued = false
    } else if (child.type === "escape_sequence") {
      continued = /^\\\r?\n/.test(child.text)
      if (!continued) value += unescaped(child.text)
    }
  }
  return value
}

// `\x7F` names one byte (any, in a byte string), `\u{…}` one code point.
function unescaped(sequence: string): string {
  const body = sequence.slice(1)
  const simple = SIMPLE_ESCAPES[body]
  if (simple !== undefined) return simple
  if (body.startsWith("x")) {
    const code = Number.parseInt(body.slice(1), 16)
    return Number.isNaN(code) ? sequence : String.fromCharCode(code)
  }
  if (body.startsWith("u{")) {
    const code = Number.parseInt(body.slice(2, -1).replaceAll("_", ""), 16)
    return Number.isNaN(code) || code > 0x10ffff ? sequence : String.fromCodePoint(code)
  }
  return sequence
}

/** What is written before a literal's opening quote: `b` for bytes, `c` for a C string, or none. */
function prefixOf(node: Node): string {
  const text = node.text
  const quote = text.search(/["']/)
  return (quote < 0 ? "" : text.slice(0, quote)).replace(/r#*$/, "")
}

/**
 * A string or a character literal as one spelling of its value, whichever escapes and quotes it
 * was written with; a byte or a C string keeps the prefix that makes it another type.
 */
export function canonicalString(node: Node, laidOut: boolean = isOverLines(node)): string {
  const isChar = node.type === "char_literal"
  const value = isChar ? charValueOf(node) : stringValueOf(node)
  if (value === null) return node.text
  const prefix = prefixOf(node)
  const quoted =
    prefix === "b" ? quotedBytes(value, laidOut) : quotedText(value, bracedEscape, laidOut)
  return `${prefix}${isChar ? `'${quoted.slice(1, -1)}'` : quoted}`
}

function bracedEscape(codePoint: number): string {
  return `\\u{${codePoint.toString(16)}}`
}

export function charValueOf(node: Node): string | null {
  if (node.type !== "char_literal") return null
  const text = node.text
  const open = text.indexOf("'")
  const body = text.slice(open + 1, -1)
  return body.startsWith("\\") ? unescaped(body) : body
}

/** A number as one spelling of its value's literal: lower case, without `_` separators. */
export function canonicalNumber(text: string): string {
  return text.replaceAll("_", "").toLowerCase()
}

export function isStringLiteral(node: Node): boolean {
  return (
    node.type === "string_literal" ||
    node.type === "raw_string_literal" ||
    node.type === "char_literal"
  )
}

export const NUMBER_TYPES: ReadonlySet<string> = new Set(["integer_literal", "float_literal"])
