/** How a language writes, inside a string, a character a reader cannot see or tell apart. */
export type CharacterEscape = (codePoint: number) => string

/**
 * A string's value between `"`, with what a reader cannot see written as `escaped` spells it. A
 * document's texts have their runs of whitespace collapsed where they are compared, so each space
 * of a run after the first is escaped too, or `"a  b"` and `"a b"` would be one text. A literal
 * `laidOut` over lines keeps its indentation as spaces, left to that collapse, to stay readable.
 */
export function quotedText(value: string, escaped: CharacterEscape, laidOut: boolean): string {
  const text = value.replace(/["\\]/g, (each) => `\\${each}`)
  return `"${visibleText(text, escaped, laidOut)}"`
}

/**
 * The text of a literal as it is written, its escapes kept, with what `quotedText` escapes in a
 * value written as it writes it. A backslash before such a character is left out, since the escape
 * says the same without it, and so is one that continues a line, with the line break.
 */
export function writtenText(written: string, escaped: CharacterEscape, laidOut: boolean): string {
  const text = written.replace(/\\(.)/gsu, (pair, character: string) => {
    if (character === "\n") return ""
    return isInvisible(character) ? character : pair
  })
  return visibleText(text, escaped, laidOut)
}

function visibleText(text: string, escaped: CharacterEscape, laidOut: boolean): string {
  const lines = text.split("\n").map((line, index) => {
    const indentation = laidOut && index > 0 ? (/^ +/.exec(line)?.[0] ?? "") : ""
    const written = line
      .slice(indentation.length)
      .replace(ESCAPED, (each) => EVERYWHERE.get(each) ?? escaped(each.codePointAt(0) ?? 0))
    return indentation + written
  })
  return lines.join(String.raw`\n`)
}

function isInvisible(character: string): boolean {
  return /^(?! )[\p{Z}\p{Cc}\p{Cf}\p{Cs}]$/u.test(character)
}

const ESCAPED = /(?<= ) |(?! )[\p{Z}\p{Cc}\p{Cf}\p{Cs}]/gu

const EVERYWHERE: ReadonlyMap<string, string> = new Map([
  ["\r", String.raw`\r`],
  ["\t", String.raw`\t`],
])

/** `\u00a0`, and `\U000e0001` past the first plane, as Python and Go write a code point. */
export function shortOrLongEscape(codePoint: number): string {
  const named = BACKSPACE_AND_FORM_FEED.get(codePoint)
  if (named !== undefined) return named
  const hex = codePoint.toString(16)
  return codePoint > 0xffff ? `\\U${hex.padStart(8, "0")}` : `\\u${hex.padStart(4, "0")}`
}

/** `\b` and `\f`, which JavaScript, Python and Go name and Rust does not. */
export const BACKSPACE_AND_FORM_FEED: ReadonlyMap<number, string> = new Map([
  [0x08, String.raw`\b`],
  [0x0c, String.raw`\f`],
])

/** A bytes literal's value between `"`, each byte outside printable ASCII as `\xa0`. */
export function quotedBytes(value: string, laidOut: boolean): string {
  return quotedText(value, byteEscape, laidOut).replace(/[^ -~]/gu, (byte) =>
    byteEscape(byte.codePointAt(0) ?? 0),
  )
}

function byteEscape(codePoint: number): string {
  return `\\x${codePoint.toString(16).padStart(2, "0")}`
}
