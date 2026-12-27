import { UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import {
  literalSegment,
  parameterSegment,
  pathOf,
  type SegmentReader,
} from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { type PythonFile, textPieces } from "./reading"

/** Starlette's: `{id}`, `{id:int}`, and `{rest:path}` for the rest of the path. */
export const bracedSegment: SegmentReader = segmentReader(
  /^\{(?<name>[^\W\d]\w*)(?::(?<converter>[^\W\d]\w*))?\}$/u,
)

/** Werkzeug's and Django's: `<id>`, `<int:id>`, and `<path:rest>` for the rest of the path. */
export const angledSegment: SegmentReader = segmentReader(
  /^<(?:(?<converter>[^\W\d]\w*)(?:\([^()]*\))?:)?(?<name>[^\W\d]\w*)>$/u,
)

const REST_CONVERTER = "path"

function segmentReader(parameter: RegExp): SegmentReader {
  return (segment, isLast) => {
    const { name, converter } = parameter.exec(segment)?.groups ?? {}
    if (name === undefined) return literalSegment(segment)
    return parameterSegment(name, converter === REST_CONVERTER, isLast)
  }
}

/**
 * The path a route is written with, in the core's grammar: led by the prefix no file says where the
 * file does not spell its beginning, and null where it leaves out more than that.
 */
export function writtenPath(node: Node, file: PythonFile, read: SegmentReader): string | null {
  return pathOf(textPieces(node, file), read)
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
