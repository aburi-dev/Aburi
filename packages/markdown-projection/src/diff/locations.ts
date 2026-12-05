import type { Symbol as IRSymbol } from "@aburi/types"
import { inlineCode } from "../format"

/** The revision a location is read in. */
export type Revision = "base" | "head"

export interface SourceLocation {
  readonly revision: Revision
  /** The file's path relative to the workspace root, as the IR holds it. */
  readonly file: string
  /** 1-based. */
  readonly line: number
}

/** The URL a location links to, or null where it has none. */
export type SourceUrl = (location: SourceLocation) => string | null

/** How the report writes where a Symbol is. */
export interface Locator {
  /** `file:line` in a span, where `label` stands for the file when given. */
  place(symbol: IRSymbol, revision: Revision, label?: string): string
  /** `L<n>`, for a row that names the file already. */
  line(symbol: IRSymbol, revision: Revision): string
}

export function makeLocator(sourceUrl: SourceUrl | null): Locator {
  // A base line written bare reads as the head's, which the entry's other lines are.
  const marked = (text: string, revision: Revision) =>
    revision === "base" ? `${text} (base)` : text
  const linked = (text: string, symbol: IRSymbol, revision: Revision) => {
    const url = sourceUrl?.({ revision, file: symbol.source.file, line: symbol.source.startLine })
    return url === undefined || url === null ? text : `[${text}](${linkDestination(url)})`
  }
  return {
    place(symbol, revision, label = symbol.source.file) {
      const span = inlineCode(`${label}:${symbol.source.startLine}`)
      return marked(linked(span, symbol, revision), revision)
    },
    line(symbol, revision) {
      const text = `${revision === "base" ? "base " : ""}L${symbol.source.startLine}`
      return linked(text, symbol, revision)
    },
  }
}

// A space, an angle bracket or an unbalanced parenthesis ends a link's destination early, and a
// pipe a table cell.
function linkDestination(url: string): string {
  return url.replace(/[\s<>()|]/gu, (ch) => PERCENT_ENCODED[ch] ?? encodeURIComponent(ch))
}

const PERCENT_ENCODED: Readonly<Record<string, string>> = { "(": "%28", ")": "%29" }
