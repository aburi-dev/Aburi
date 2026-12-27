import { textPieces } from "@aburi/go-support"
import {
  literalSegment,
  parameterSegment,
  pathOf,
  type SegmentReader,
} from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

// `:id` matches one segment and `*path` what is left, each to the end of its segment.
const PARAMETER = /^(?<kind>[:*])(?<name>[^:*{}]+)$/

const ginSegment: SegmentReader = (segment, isLast) => {
  const { kind, name } = PARAMETER.exec(segment)?.groups ?? {}
  if (name !== undefined) return parameterSegment(name, kind === "*", isLast)
  return /(?:^|[^\\]):/.test(segment) ? null : literalSegment(segment.replaceAll("\\:", ":"))
}

/** The path a route or a group is written with, in the core's grammar; gin adds a `/` left out. */
export function writtenPath(node: Node): string | null {
  const [first, ...rest] = textPieces(node)
  if (first === undefined) return null
  const rooted = first === null || first.startsWith("/") ? first : `/${first}`
  return pathOf([rooted, ...rest], ginSegment)
}
