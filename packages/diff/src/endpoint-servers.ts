import { routePattern, UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import type { Symbol as IRSymbol, Route } from "@aburi/types"
import { appendTo } from "./collections"
import { sameEndpoint } from "./routes"

const ANY_METHOD = "*"

/** A route of the head's that a request for an endpoint of the base's reaches. */
export interface EndpointServer {
  readonly symbol: IRSymbol
  readonly route: Route
  /**
   * Whether the two are read as one only because one side's scan could not read the prefix the
   * other's did, which any endpoint of that ending would be as well.
   */
  readonly byEnding: boolean
}

/** Who in the head serves an endpoint of the base's. */
export interface EndpointServers {
  /** The routes of `symbol` a request for `route` reaches. */
  within(symbol: IRSymbol, route: Route): readonly Route[]
  /** Every route a request for `route` reaches, whichever Symbol serves it. */
  of(route: Route): readonly EndpointServer[]
}

/** Read from the Symbols of the two documents that count, those of test code left out or in. */
export function endpointServers(
  base: readonly IRSymbol[],
  head: readonly IRSymbol[],
): EndpointServers {
  const known = new Set(base.flatMap(({ routes = [] }) => routes.map(endpointKey)))
  const byEndpoint = new Map<string, EndpointServer[]>()
  // An endpoint both sides list is itself, so only one the head lists anew can be the one the base
  // wrote with a prefix its scan could not read, or without.
  const unplacedAnew = new Map<string, EndpointServer[]>()
  const placedAnew = new Map<string, EndpointServer[]>()
  for (const symbol of head) {
    for (const route of symbol.routes ?? []) {
      appendTo(byEndpoint, endpointKey(route), { symbol, route, byEnding: false })
      if (route.protocol !== "http" || known.has(endpointKey(route))) continue
      const anew = { symbol, route, byEnding: true }
      if (isUnplaced(route)) appendTo(unplacedAnew, endpointKey(route), anew)
      else for (const ending of endingsOf(route)) appendTo(placedAnew, ending, anew)
    }
  }
  const servingExactly = (route: Route) => [
    ...(byEndpoint.get(endpointKey(route)) ?? []),
    ...(route.method === ANY_METHOD
      ? []
      : (byEndpoint.get(endpointKey(underAnyMethod(route))) ?? [])),
  ]
  const servingByEnding = (route: Route) => {
    if (route.protocol !== "http") return []
    const methods = route.method === ANY_METHOD ? [route] : [route, underAnyMethod(route)]
    return methods.flatMap((asked) =>
      isUnplaced(asked)
        ? (placedAnew.get(endpointKey(asked)) ?? [])
        : endingsOf(asked).flatMap((ending) => unplacedAnew.get(ending) ?? []),
    )
  }
  return {
    within: (symbol, route) =>
      (symbol.routes ?? []).filter(
        (other) => sameEndpoint(route, other) || sameEndpoint(underAnyMethod(route), other),
      ),
    of: (route) => [...servingExactly(route), ...servingByEnding(route)],
  }
}

/** Whether a prefix its scan could not read leads the path. */
export function isUnplaced({ protocol, path }: Route): boolean {
  return protocol === "http" && path.startsWith(UNKNOWN_HTTP_PREFIX)
}

export function endpointKey({ protocol, method, path }: Route): string {
  return JSON.stringify([protocol, method, protocol === "http" ? routePattern(path) : path])
}

function underAnyMethod(route: Route): Route {
  return { ...route, method: ANY_METHOD }
}

/**
 * The keys of the unplaced routes a placed one may be, each its path less some of its leading
 * segments. The bare prefix is none of them: it says nothing of which endpoint it is.
 */
function endingsOf(route: Route): string[] {
  const segments = route.path.split("/").filter((segment) => segment.length > 0)
  return segments.map((_, index) =>
    endpointKey({ ...route, path: `${UNKNOWN_HTTP_PREFIX}${segments.slice(index).join("/")}` }),
  )
}
