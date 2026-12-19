import { routePathOfPattern } from "@aburi/core"

/** A path written in place, or `null` for one the module computes. */
export type WrittenPath = string | null

const OPTIONAL_PARAMETER = /^:([A-Za-z_$][\w$]*)\?$/

/**
 * The paths Hono serves a route at, its pieces joined as `basePath` and `route` join them, in the
 * one form routes are declared in: two where its last segment is an optional parameter, which
 * Hono serves with and without. `null` where a piece is not written in place or says what that
 * form cannot: a parameter its pattern narrows (`:id{[0-9]+}`), a wildcard within a segment.
 */
export function honoRoutePaths(pieces: readonly WrittenPath[]): string[] | null {
  const segments: string[] = []
  for (const piece of pieces) {
    if (piece === null) return null
    segments.push(...piece.split("/").filter((segment) => segment.length > 0))
  }
  const optional = OPTIONAL_PARAMETER.exec(segments.at(-1) ?? "")?.[1]
  const spellings =
    optional === undefined
      ? [segments]
      : [segments.slice(0, -1), [...segments.slice(0, -1), `:${optional}`]]
  const paths: string[] = []
  for (const spelling of spellings) {
    if (spelling.some(isOutsideSharedSyntax)) return null
    const path = routePathOfPattern([spelling.join("/")])
    if (path === null) return null
    paths.push(path)
  }
  return [...new Set(paths)]
}

// Hono reads `*` alone as any run of segments, as Express does, but gives a segment that starts with
// `*` or `{` no meaning Express's syntax shares.
function isOutsideSharedSyntax(segment: string): boolean {
  return (segment.startsWith("*") && segment !== "*") || segment.startsWith("{")
}
