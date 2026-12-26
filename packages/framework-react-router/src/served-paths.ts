import { type RoutePathSegment, routePathsOfSegments } from "@aburi/core"
import type { RouteDeclaration } from "@aburi/types"
import type { RouteExportRole } from "./roles"
import type { RouteModule } from "./route-module"

/** The methods React Router hands each function that runs on the server, `HEAD` as the `GET` it is. */
const METHODS: ReadonlyMap<RouteExportRole, readonly string[]> = new Map([
  ["loader", ["GET"]],
  ["action", ["POST", "PUT", "PATCH", "DELETE"]],
])

/**
 * What the module's data functions serve. A request goes to the route that matches the whole of its
 * path, which neither the root module's nor a pathless layout's does.
 */
export function servedRoutes(
  roles: readonly RouteExportRole[],
  module: RouteModule,
): RouteDeclaration[] {
  const methods = roles.flatMap((role) => METHODS.get(role) ?? [])
  if (methods.length === 0 || module.evidence === "root") return []
  const paths = module.routes.flatMap(({ path, pathless }) =>
    path === null || pathless ? [] : servedPaths(path),
  )
  if (paths.length === 0) return []
  return [
    { kind: "scope", protocol: "http", root: true },
    ...[...new Set(paths)].flatMap((path) =>
      methods.map(
        (method): RouteDeclaration => ({ kind: "endpoint", protocol: "http", method, path }),
      ),
    ),
  ]
}

/** Each path a route's pattern matches; none for one the form routes are declared in cannot say. */
export function servedPaths(pattern: string): string[] {
  const written = pattern.split("/").filter((segment) => segment.length > 0)
  const segments: RoutePathSegment[] = []
  for (const [index, segment] of written.entries()) {
    const optional = segment.endsWith("?")
    const text = servedSegment(
      optional ? segment.slice(0, -1) : segment,
      index === written.length - 1,
    )
    if (text === null) return []
    segments.push({ text, optional })
  }
  return routePathsOfSegments(segments) ?? []
}

const PARAMETER = /^:([\w-]+)$/

function servedSegment(segment: string, last: boolean): string | null {
  if (segment === "*") return last ? "{...}" : null
  const name = PARAMETER.exec(segment)?.[1]
  if (name !== undefined) return `{${name}}`
  return /[:{}*?#]/.test(segment) ? null : segment
}
