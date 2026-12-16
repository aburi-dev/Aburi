/**
 * The text of an error leaf, one `(ERROR "…")` per piece: recovery merges the characters it cannot
 * lex into one leaf across whitespace and line breaks, which a reformat moves.
 */
export function unlexedPieces(text: string): string {
  return text
    .split(/\s+/)
    .filter((piece) => piece.length > 0)
    .map((piece) => `(ERROR ${JSON.stringify(piece)})`)
    .join(" ")
}
