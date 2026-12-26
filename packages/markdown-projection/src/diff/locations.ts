import type { Symbol as IRSymbol } from "@aburi/types"
import { inlineCode, lineNumber, type Revision } from "../format"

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
  /** `file:line` in a span, for a line inside a Symbol. */
  at(file: string, line: number, revision: Revision): string
  /** `L<n>`, for a row that names the file already. */
  line(symbol: IRSymbol, revision: Revision): string
  /** `L<n>` of a file, for a row about no Symbol. */
  fileLine(file: string, line: number, revision: Revision): string
}

export function makeLocator(sourceUrl: SourceUrl | null): Locator {
  // A base location written bare reads as the head's, which the entry's other lines are.
  const marked = (text: string, revision: Revision) =>
    revision === "base" ? `${text} (base)` : text
  const linked = (text: string, location: SourceLocation) => {
    const url = sourceUrl?.(location)
    return url === undefined || url === null ? text : `[${text}](${linkDestination(url)})`
  }
  const placed = (label: string, location: SourceLocation) =>
    marked(linked(inlineCode(`${label}:${location.line}`), location), location.revision)
  const startOf = ({ source }: IRSymbol, revision: Revision): SourceLocation => ({
    revision,
    file: source.file,
    line: source.startLine,
  })
  return {
    place(symbol, revision, label = symbol.source.file) {
      return placed(label, startOf(symbol, revision))
    },
    at(file, line, revision) {
      return placed(file, { revision, file, line })
    },
    line(symbol, revision) {
      const start = startOf(symbol, revision)
      return linked(lineNumber(start.line, revision), start)
    },
    fileLine(file, line, revision) {
      return linked(lineNumber(line, revision), { revision, file, line })
    },
  }
}

// A space, an angle bracket or an unbalanced parenthesis ends a link's destination early, and a
// pipe a table cell.
function linkDestination(url: string): string {
  return url.replace(/[\s<>()|]/gu, (ch) => PERCENT_ENCODED[ch] ?? encodeURIComponent(ch))
}

const PERCENT_ENCODED: Readonly<Record<string, string>> = { "(": "%28", ")": "%29" }
