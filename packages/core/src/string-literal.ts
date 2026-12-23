import { type SyntaxNode, unwrapValue, writtenChildren } from "./syntax-node"

export interface DecodedLiteral {
  value: string
  whole: boolean
}

export function decodeStringLiteral(node: SyntaxNode): DecodedLiteral {
  const parts: string[] = []
  let whole = true
  for (const child of node.namedChildren) {
    if (child === null) continue
    if (child.type === "string_fragment") parts.push(child.text)
    else if (child.type === "escape_sequence") parts.push(decodeEscapeSequence(child.text))
    else whole = false
  }
  return { value: parts.join(""), whole }
}

export function decodeStringLiteralOrRaw(node: SyntaxNode): string {
  const { value, whole } = decodeStringLiteral(node)
  if (whole || value !== "") return value
  const raw = node.text
  return raw.length >= 2 && QUOTE.test(raw) ? raw.slice(1, -1) : raw
}

const QUOTE = /^["'`]/

export function decodeEscapeSequence(raw: string): string {
  if (raw.length < 2 || raw[0] !== "\\") return raw
  const body = raw.slice(1)

  if (LINE_TERMINATOR.test(body)) return ""

  const named = NAMED_ESCAPES.get(body)
  if (named !== undefined) return named

  if (body.startsWith("u{")) {
    const codePoint = Number.parseInt(body.slice(2, -1), 16)
    if (Number.isNaN(codePoint) || codePoint > MAX_CODE_POINT) return body
    return String.fromCodePoint(codePoint)
  }
  if (body.startsWith("u") || body.startsWith("x")) {
    const codeUnit = Number.parseInt(body.slice(1), 16)
    return Number.isNaN(codeUnit) ? body : String.fromCharCode(codeUnit)
  }

  return body
}

const MAX_CODE_POINT = 0x10ffff

const NAMED_ESCAPES: ReadonlyMap<string, string> = new Map([
  ["n", "\n"],
  ["t", "\t"],
  ["r", "\r"],
  ["b", "\b"],
  ["f", "\f"],
  ["v", "\v"],
  ["0", "\0"],
])

/** CRLF is one continuation, not two, so the whole body is matched rather than the first char. */
const LINE_TERMINATOR = /^(\r\n|[\n\r\u2028\u2029])$/

export function readStaticString(node: SyntaxNode): string | null {
  if (node.type === "template_string") {
    for (const child of node.namedChildren) {
      if (child?.type === "template_substitution") return null
    }
  } else if (node.type !== "string") {
    return null
  }
  return decodeStringLiteralOrRaw(node)
}

/** Whether an expression is a string however it is put together: a literal, or a `+` that joins one. */
export function isStringValue(value: SyntaxNode): boolean {
  const unread = [value]
  for (let written = unread.pop(); written !== undefined; written = unread.pop()) {
    const part = unwrapValue(written)
    if (part.type === "string" || part.type === "template_string") return true
    if (part.type !== "binary_expression") continue
    if (part.childForFieldName("operator")?.type === "+") unread.push(...writtenChildren(part))
  }
  return false
}

/**
 * A template literal's text around its substitutions, one more piece than it has substitutions, or
 * null for a node that is not a template literal with a substitution.
 */
export function readTemplatePieces(node: SyntaxNode): string[] | null {
  if (node.type !== "template_string") return null
  const pieces: string[] = []
  let piece = ""
  for (const child of node.namedChildren) {
    if (child === null) continue
    if (child.type === "string_fragment") piece += child.text
    else if (child.type === "escape_sequence") piece += decodeEscapeSequence(child.text)
    else if (child.type === "template_substitution") {
      pieces.push(piece)
      piece = ""
    }
  }
  if (pieces.length === 0) return null
  pieces.push(piece)
  return pieces
}
