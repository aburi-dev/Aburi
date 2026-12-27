import type { Node } from "web-tree-sitter"
import { lookupName, scopesOf } from "./scopes"
import { pathSegments, withoutCratesRoot } from "./types"

/**
 * The path a name or a path stands for, `axum`, `routing` and `get` for the `get` that
 * `use axum::routing::get` binds, or as it is written where nothing in the file binds it; null for
 * what the file itself declares.
 */
export function usedPath(written: Node): readonly string[] | null {
  const segments = pathSegments(written)
  return segments === null ? null : usedPathOf(segments, written)
}

/** As `usedPath`, for the segments of a path `at` writes, as `namedTypeOf` gives a type's. */
export function usedPathOf(segments: readonly string[], at: Node): readonly string[] | null {
  const [head, ...rest] = segments
  if (head === undefined) return null
  const found = lookupName(scopesOf(at.tree), at, head)
  if (found.where === "import") return [...found.binding.path, ...rest]
  return found.where === "unbound" ? [withoutCratesRoot(head), ...rest] : null
}
