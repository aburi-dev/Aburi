import { routePathsOfPattern, routePattern, UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import type { Symbol as IRSymbol, Route } from "@aburi/types"
import { entriesOf, methodOf } from "./entries"

/** The paths a route written `/files/*` or `/users/:id?` is served at, a parameter's name left out. */
export function writtenPaths(written: string): readonly string[] {
  return (routePathsOfPattern([written]) ?? [written]).map(routePattern)
}

/**
 * The Symbol, its routes read from what registers them where its framework records none. No such
 * registration says what its app is mounted under.
 */
export function withWrittenRoutes(symbol: IRSymbol): IRSymbol {
  if (symbol.routes !== undefined || symbol.unplacedRoutes === true) return symbol
  const routes = new Map(
    [...routesOfHeadings(symbol), ...routeOfDeclaration(symbol)].map((route) => [
      `${route.method} ${route.path}`,
      route,
    ]),
  )
  return routes.size === 0 ? symbol : { ...symbol, routes: [...routes.values()] }
}

function routesOfHeadings(symbol: IRSymbol): Route[] {
  return entriesOf(symbol).flatMap(({ heading }) =>
    heading?.kind === "route" && heading.path !== null ? written(heading.method, heading.path) : [],
  )
}

const ROUTE_DECLARATION = /^framework:[^:]+:route:(?:.*\.)?(\w+)$/
const PATH_LITERAL = "path-literal:"

function routeOfDeclaration({ extKind, derivedBy }: IRSymbol): Route[] {
  if (extKind?.endsWith(":route") !== true) return []
  const [verb] = derivedBy.flatMap((entry) => ROUTE_DECLARATION.exec(entry)?.[1] ?? [])
  const path = derivedBy.find((entry) => entry.startsWith(PATH_LITERAL))
  if (verb === undefined || path === undefined) return []
  return written(methodOf(verb), path.slice(PATH_LITERAL.length))
}

function written(method: string, path: string): Route[] {
  return writtenPaths(path).map((served) => ({
    protocol: "http",
    method,
    path: `${UNKNOWN_HTTP_PREFIX}${served.replace(/^\//, "")}`,
  }))
}
