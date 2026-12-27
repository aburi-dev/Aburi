import { routePattern, UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import type { Symbol as IRSymbol, Route } from "@aburi/types"

/** The endpoints one side of a pair serves and the other does not, a parameter's name aside. */
export interface RouteShift {
  readonly lost: readonly Route[]
  readonly gained: readonly Route[]
}

const NO_SHIFT: RouteShift = { lost: [], gained: [] }

export function routeShift(base: IRSymbol, head: IRSymbol): RouteShift {
  const was = base.routes ?? []
  const now = head.routes ?? []
  // A base that lists none may be one whose scan read no routes, which says nothing about them.
  if (was.length === 0) return NO_SHIFT
  // A side with an endpoint its scan placed nowhere may serve there what it does not list.
  return {
    lost: head.unplacedRoutes === true ? [] : unserved(was, now),
    gained: base.unplacedRoutes === true ? [] : unserved(now, was),
  }
}

/** Whether a request that reached the base Symbol no longer reaches the head one, or the reverse. */
export function servesOtherRoutes(base: IRSymbol, head: IRSymbol): boolean {
  const { lost, gained } = routeShift(base, head)
  return lost.length > 0 || gained.length > 0
}

function unserved(routes: readonly Route[], served: readonly Route[]): Route[] {
  return routes.filter((route) => !served.some((other) => sameEndpoint(route, other)))
}

export function sameEndpoint(a: Route, b: Route): boolean {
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
