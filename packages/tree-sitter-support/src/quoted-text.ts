/**
 * A string's value between `"`, escaped as JSON writes one, and with what a reader cannot see
 * written as `escaped` spells it. Every string of an IR has its runs of whitespace collapsed, so each
 * space of a run after the first is escaped too, or `"a  b"` and `"a b"` would be one text. The
 * indentation of a string written over lines is left to the collapse, which keeps it readable.
 */
export function quotedText(value: string, escaped: (codePoint: number) => string): string {
  const lines = value.split("\n").map((line, index) => {
    const indentation = index === 0 ? "" : (/^ +/.exec(line)?.[0] ?? "")
    const written = JSON.stringify(line.slice(indentation.length)).slice(1, -1)
    return indentation + written.replace(HIDDEN, (hidden) => escaped(hidden.codePointAt(0) ?? 0))
  })
  return `"${lines.join(String.raw`\n`)}"`
}

const HIDDEN = /(?<= ) |(?! )[\p{Z}\p{Cc}\p{Cf}]/gu

/** `\u00a0`, and `\U000e0001` past the first plane, as Python and Go write a code point. */
export function shortOrLongEscape(codePoint: number): string {
  const hex = codePoint.toString(16)
  return codePoint > 0xffff ? `\\U${hex.padStart(8, "0")}` : `\\u${hex.padStart(4, "0")}`
}
