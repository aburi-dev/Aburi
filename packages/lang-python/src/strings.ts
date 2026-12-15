import type { Node } from "web-tree-sitter"

/** A string literal's prefix, quotes and content, as the parser spans them. */
interface StringParts {
  /** Lower-cased, `u` left out, the letters in code-unit order: `br` for `Rb'…'`. */
  readonly prefix: string
  readonly interpolations: readonly Node[]
}

function partsOf(node: Node): StringParts | null {
  const start = node.child(0)
  const end = node.child(node.childCount - 1)
  if (start?.type !== "string_start" || end?.type !== "string_end" || start.equals(end)) {
    return null
  }
  const opening = start.text
  const quote = /["']+$/.exec(opening)?.[0] ?? ""
  if (quote.length === 0) return null
  const prefix = [...opening.slice(0, opening.length - quote.length).toLowerCase()]
    .filter((letter) => letter !== "u")
    .sort()
    .join("")
  const interpolations = node.namedChildren.filter(
    (child): child is Node => child !== null && child.type === "interpolation",
  )
  return { prefix, interpolations }
}

/**
 * The value a string literal holds, for one that interpolates nothing; null for an f-string or a
 * t-string with a substitution, and for one the parser could not close.
 */
export function stringValueOf(node: Node): string | null {
  if (node.type !== "string") return null
  const read = stringPiecesOf(node)
  if (read === null) return null
  const [only, ...more] = read.pieces
  if (more.length > 0 || typeof only === "object") return null
  return only ?? ""
}

/** A string literal read as its prefix and the pieces between its quotes, escapes decoded. */
export interface StringPieces {
  /** Lower-cased, `u` and `r` left out, the letters in code-unit order: `b` for `Rb'…'`. */
  readonly kind: string
  /** Its text, and in an f-string or a t-string each substitution where it is written. */
  readonly pieces: readonly (string | Node)[]
}

export function stringPiecesOf(node: Node): StringPieces | null {
  const parts = partsOf(node)
  if (parts === null || node.hasError) return null
  const raw = parts.prefix.includes("r")
  const kind = parts.prefix.replace("r", "")
  const templated = substitutes(kind)
  const read = (written: string): string => {
    const text = templated ? written.replace(DOUBLED_BRACE, (pair) => pair.charAt(0)) : written
    return raw ? text : decodeEscapes(text, parts.prefix)
  }
  const source = node.text
  const pieces: (string | Node)[] = []
  let at = node.child(0)?.endIndex ?? node.startIndex
  const literal = (to: number): void => {
    const written = source.slice(at - node.startIndex, to - node.startIndex)
    if (written.length > 0) pieces.push(read(written))
  }
  for (const interpolation of parts.interpolations) {
    literal(interpolation.startIndex)
    pieces.push(interpolation)
    at = interpolation.endIndex
  }
  literal(node.child(node.childCount - 1)?.startIndex ?? node.endIndex)
  return { kind, pieces }
}

/**
 * A string literal in one spelling whatever quotes and escapes write it: its value between `"`,
 * escaped as JSON writes one, behind the prefix that changes what it is (`b`, `f`, `t`). An
 * f-string keeps its text between substitutions, and `respell` writes what each holds.
 */
export function canonicalString(node: Node, respell: (expression: Node) => string): string {
  const read = stringPiecesOf(node)
  if (read === null) return node.text
  const templated = substitutes(read.kind)
  const text = read.pieces
    .map((piece) => {
      if (typeof piece !== "string") return `{${interpolationText(piece, respell)}}`
      return templated ? piece.replace(BRACE, (brace) => brace.repeat(2)) : piece
    })
    .join("")
  return `${read.kind}${quoted(text)}`
}

// An f-string or a t-string writes a brace of its text twice, as one alone opens a substitution.
function substitutes(kind: string): boolean {
  return kind.includes("f") || kind.includes("t")
}

const DOUBLED_BRACE = /\{\{|\}\}/g

const BRACE = /[{}]/g

function interpolationText(interpolation: Node, respell: (expression: Node) => string): string {
  const expression = interpolation.childForFieldName("expression")
  const conversion = interpolation.childForFieldName("type_conversion")
  const format = interpolation.childForFieldName("format_specifier")
  const debug = interpolation.children.some((child) => child?.type === "=")
  return [
    expression === null ? "" : respell(expression),
    debug ? "=" : "",
    conversion?.text ?? "",
    format?.text ?? "",
  ].join("")
}

const SIMPLE_ESCAPES: ReadonlyMap<string, string> = new Map([
  ["\n", ""],
  ["\\", "\\"],
  ["'", "'"],
  ['"', '"'],
  ["a", "\x07"],
  ["b", "\b"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["v", "\v"],
])

// Python keeps a backslash it reads no escape in, so `\d` is the two characters it is written as;
// a bytes literal reads no `\u`, `\U` or `\N`.
function decodeEscapes(written: string, prefix: string): string {
  const bytes = prefix.includes("b")
  const pattern = bytes
    ? /\\(\n|[\\'"abfnrtv]|[0-7]{1,3}|x[0-9a-fA-F]{2})/g
    : /\\(\n|[\\'"abfnrtv]|[0-7]{1,3}|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8})/g
  return written.replace(pattern, (whole, sequence: string) => {
    const simple = SIMPLE_ESCAPES.get(sequence)
    if (simple !== undefined) return simple
    const code =
      sequence[0] === "x" || sequence[0] === "u" || sequence[0] === "U"
        ? Number.parseInt(sequence.slice(1), 16)
        : Number.parseInt(sequence, 8)
    return code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : whole
  })
}

function quoted(value: string): string {
  return JSON.stringify(value).replace(UNSEEN, (character) => {
    const code = character.codePointAt(0) ?? 0
    const hex = code.toString(16)
    return code > 0xffff ? `\\U${hex.padStart(8, "0")}` : `\\u${hex.padStart(4, "0")}`
  })
}

// JSON.stringify escapes the C0 controls; the other controls, the format characters and every
// whitespace character but the space are left to this.
const UNSEEN = /(?! )[\p{Z}\p{Cc}\p{Cf}]/gu

/**
 * A number with the spelling a formatter may rewrite settled: lower case, no `_` between digits,
 * and for a decimal float its leading and trailing zeros and its exponent's sign and zeros, so
 * `0XFF` reads as `0xff`, `1_000` as `1000`, `1.50` as `1.5`, `.5E+01` as `0.5e1`. A float keeps
 * its point, which tells it from an integer: `5.` reads as `5.0`.
 */
export function canonicalNumber(text: string): string {
  const lower = text.toLowerCase().replaceAll("_", "")
  if (/^0[box]/.test(lower)) return lower
  const match = /^(\d*)(?:\.(\d*))?(?:e([+-]?)(\d+))?(j?)$/.exec(lower)
  if (match === null) return lower
  const [, whole = "", fraction, sign = "", exponent, imaginary = ""] = match
  const integer = whole.replace(/^0+(?=\d)/, "") || "0"
  const point =
    fraction === undefined ? "" : `.${fraction.replace(/0+$/, "") || (exponent ? "" : "0")}`
  const power =
    exponent === undefined ? "" : `e${sign === "-" ? "-" : ""}${exponent.replace(/^0+(?=\d)/, "")}`
  return `${integer}${point === "." ? "" : point}${power}${imaginary}`
}
