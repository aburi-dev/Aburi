import { textPieces } from "@aburi/rust-support"
import {
  literalSegment,
  parameterSegment,
  pathOf,
  type SegmentReader,
} from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

// `{id}` and `{*rest}` since 0.8, `:id` and `*rest` before.
const PARAMETER = /^(?:\{(?<rest>\*?)(?<name>[^{}*]+)\}|(?<kind>[:*])(?<named>[^:*{}]+))$/

const axumSegment: SegmentReader = (segment, isLast) => {
  const { rest, name, kind, named } = PARAMETER.exec(segment)?.groups ?? {}
  if (name !== undefined) return parameterSegment(name, rest === "*", isLast)
  if (named !== undefined) return parameterSegment(named, kind === "*", isLast)
  return literalSegment(segment.replaceAll("{{", "{").replaceAll("}}", "}"))
}

/** The path a route or a nested router is written with, in the core's grammar. */
export function writtenPath(node: Node): string | null {
  return pathOf(textPieces(node), axumSegment)
}
