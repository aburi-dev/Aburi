import type { PartlyReadFile } from "@aburi/types"
import { hashRawString } from "../fingerprint/hash"
import type { ReadFile } from "../lsp"
import { compareBy } from "../order"
import type { ParseErrorRecord } from "./collate"

/** The files whose Symbols the Document holds although the parse recovered from an error in them. */
export function partlyReadFiles(
  parseErrors: readonly ParseErrorRecord[],
  read: ReadonlyMap<string, ReadFile>,
): PartlyReadFile[] {
  return parseErrors
    .flatMap(({ file, errors }): PartlyReadFile[] => {
      const content = read.get(file)?.content
      if (content === undefined) return []
      const contentHash = hashRawString(content.replaceAll("\r\n", "\n"))
      return [
        { path: file, errorCount: errors.length, firstErrorLine: firstLine(errors), contentHash },
      ]
    })
    .sort(compareBy((file) => file.path))
}

// Nothing has held a plugin to a line the Document can say.
function firstLine(errors: ParseErrorRecord["errors"]): number {
  const lines = errors.map((error) => error.line).filter((line) => Number.isSafeInteger(line))
  return Math.max(
    1,
    lines.reduce((first, line) => Math.min(first, line), lines[0] ?? 1),
  )
}
