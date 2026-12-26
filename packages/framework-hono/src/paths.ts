import { routePathsOfPattern } from "@aburi/core"

/** A path written in place, or `null` for one the module computes. */
export type WrittenPath = string | null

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
  const last = segments.length - 1
  const shared = segments.every((segment, index) => isSharedSyntax(segment, index === last))
  return shared ? routePathsOfPattern(segments) : null
}

// Hono reads `*` alone as any run of segments, as Express does, and a last parameter's `?` too, but
// gives a named wildcard, a brace or a `?` anywhere else no meaning Express's syntax shares.
function isSharedSyntax(segment: string, last: boolean): boolean {
  if (segment.startsWith("*")) return segment === "*"
  return !segment.includes("{") && (last || !segment.endsWith("?"))
}
