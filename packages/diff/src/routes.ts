import { UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import type { Symbol as IRSymbol, Route } from "@aburi/types"

/** A path as the router matches it: a parameter's name is the handler's own. */
export function routePattern(path: string): string {
  return path.split("/").map(withoutParameterName).join("/")
}

function withoutParameterName(segment: string): string {
  if (!segment.startsWith("{")) return segment
  return segment.endsWith("...}") ? "{...}" : "{}"
}

/** Whether a request that reached the base Symbol no longer reaches the head one, or the reverse. */
export function servesOtherRoutes(base: IRSymbol, head: IRSymbol): boolean {
  const was = base.routes ?? []
  const now = head.routes ?? []
  // A base that lists none may be one whose scan read no routes, which says nothing about them.
  if (was.length === 0) return false
  return !(servesAll(was, now) && servesAll(now, was))
}

function servesAll(routes: readonly Route[], served: readonly Route[]): boolean {
  return routes.every((route) => served.some((other) => sameEndpoint(route, other)))
}

function sameEndpoint(a: Route, b: Route): boolean {
  if (a.protocol !== b.protocol || a.method !== b.method) return false
  if (a.protocol !== "http") return a.path === b.path
  const [one, other] = [routePattern(a.path), routePattern(b.path)]
  return one === other || endsUnderUnknownPrefix(one, other) || endsUnderUnknownPrefix(other, one)
}

// One side's scan may have read the mount the other's could not.
function endsUnderUnknownPrefix(unplaced: string, placed: string): boolean {
  if (!unplaced.startsWith(UNKNOWN_HTTP_PREFIX) || placed.startsWith(UNKNOWN_HTTP_PREFIX)) {
    return false
  }
  const written = unplaced.slice(UNKNOWN_HTTP_PREFIX.length - 1)
  return written === "/" || placed.endsWith(written)
}
