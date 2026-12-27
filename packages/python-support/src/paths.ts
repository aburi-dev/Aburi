import { UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { type PythonFile, textPieces } from "./reading"

/** One segment of a route's path in the core's grammar; null for one the grammar has no form for. */
export type SegmentReader = (segment: string, isLast: boolean) => string | null

/** Starlette's: `{id}`, `{id:int}`, and `{rest:path}` for the rest of the path. */
export const bracedSegment: SegmentReader = segmentReader(
  /^\{(?<name>[^\W\d]\w*)(?::(?<converter>[^\W\d]\w*))?\}$/u,
)

/** Werkzeug's and Django's: `<id>`, `<int:id>`, and `<path:rest>` for the rest of the path. */
export const angledSegment: SegmentReader = segmentReader(
  /^<(?:(?<converter>[^\W\d]\w*)(?:\([^()]*\))?:)?(?<name>[^\W\d]\w*)>$/u,
)

const REST_CONVERTER = "path"
// What a route's literal cannot hold: a parameter beside text, or what a URL's path never reads as.
const NO_LITERAL = /[{}<>*?#]|^\.\.?$/

function segmentReader(parameter: RegExp): SegmentReader {
  return (segment, isLast) => {
    const { name, converter } = parameter.exec(segment)?.groups ?? {}
    if (name === undefined) return NO_LITERAL.test(segment) ? null : segment
    if (converter !== REST_CONVERTER) return `{${name}}`
    return isLast ? `{${name}...}` : null
  }
}

/**
 * The path a route is written with, in the core's grammar: led by the prefix no file says where the
 * file does not spell its beginning, and null where it leaves out more than that.
 */
export function writtenPath(node: Node, file: PythonFile, read: SegmentReader): string | null {
  return pathOf(textPieces(node, file), read)
}

/** `writtenPath` of the pieces a file spells, null for each it does not. */
export function pathOf(pieces: readonly (string | null)[], read: SegmentReader): string | null {
  const unsaid = pieces.lastIndexOf(null)
  const said = pieces.slice(unsaid + 1).join("")
  // What follows an unsaid piece up to the next slash may be the end of a segment it begins.
  const from = unsaid < 0 ? 0 : said.indexOf("/")
  if (from < 0 || (unsaid < 0 && said !== "" && !said.startsWith("/"))) return null
  const segments = said
    .slice(from)
    .split("/")
    .filter((segment) => segment !== "")
  // A prefix alone, `f"{API}/"`, leaves out the whole path.
  if (unsaid >= 0 && segments.length === 0) return null
  const written = segments.map((segment, at) => read(segment, at === segments.length - 1))
  if (written.includes(null)) return null
  return `${unsaid < 0 ? "/" : UNKNOWN_HTTP_PREFIX}${written.join("/")}`
}

/** The path a prefix puts routes under: null for one left out or empty. */
export function writtenPrefix(
  node: Node | null,
  file: PythonFile,
  read: SegmentReader,
): string | null {
  if (node === null) return null
  const path = writtenPath(node, file, (segment) => read(segment, false))
  return path === "/" ? null : (path ?? UNKNOWN_HTTP_PREFIX)
}

/** A path as `middleware` spells it, one the file does not say whole as computed. */
export function spelledPath(path: string | null): string {
  if (path === null || path.startsWith(UNKNOWN_HTTP_PREFIX)) return COMPUTED_TARGET_SEGMENT
  const segments = path.split("/").filter((segment) => segment !== "")
  return `/${segments.join("/")}`
}
