/** How much of a text one line shows. */
const LINE_LENGTH = 200
/** How much of a cut line stands before the first character it differs in. */
const LEAD = 60

/**
 * A long text's start, or, where a text of the other side starts alike, the part where the two
 * come to differ: cut at the start, they would read as one line twice.
 */
export function cutLine(text: string, others: readonly string[] = []): string {
  if (text.length <= LINE_LENGTH) return text
  const differsAt = Math.max(
    0,
    ...others.filter((other) => other !== text).map((other) => sharedStart(text, other)),
  )
  const from = differsAt < LINE_LENGTH ? 0 : wholeCharacterAt(text, differsAt - LEAD)
  const to = wholeCharacterAt(text, Math.min(from + LINE_LENGTH, text.length))
  return `${from === 0 ? "" : "..."}${text.slice(from, to)}${to === text.length ? "" : "..."}`
}

function sharedStart(a: string, b: string): number {
  let at = 0
  while (at < a.length && a[at] === b[at]) at++
  return at
}

/** `at`, or the place before it where it falls inside a surrogate pair. */
function wholeCharacterAt(text: string, at: number): number {
  return /[\uDC00-\uDFFF]/.test(text[at] ?? "") ? at - 1 : at
}
