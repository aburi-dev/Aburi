import { referenceCalls, routePathOfPattern } from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT, type RouteDeclaration } from "@aburi/types"
import { EXPRESS_MIDDLEWARE_METHOD } from "./middleware"
import type { Registration } from "./registration-middleware"

const ALL_METHODS = "all"
const ANY_METHOD = "*"
const UNSAID_PREFIX = "*/"

/**
 * The routes a statement's registrations serve on the app or router its chain starts from, and
 * what each `use` mounts there. A chain that starts from no name declares nothing. `own` is the
 * name the declaring Symbol itself is reached by, where what it is handed is registered on.
 */
export function routesOf(
  registrations: readonly Registration[],
  own: string | null = null,
): RouteDeclaration[] {
  return registrations.flatMap(({ callee, handlers, at }): RouteDeclaration[] => {
    const on = receiverOf(callee.name, callee.leaf)
    if (on === null) return []
    const within = on === own ? {} : { on }
    if (callee.leaf === EXPRESS_MIDDLEWARE_METHOD) {
      return referenceCalls(handlers).flatMap(({ target: name }) =>
        mountPaths(at).map((path) => ({
          kind: "mount" as const,
          protocol: "http" as const,
          path,
          ...within,
          name,
        })),
      )
    }
    const method = callee.leaf === ALL_METHODS ? ANY_METHOD : callee.leaf.toUpperCase()
    return routePaths(at).map((path) => ({
      kind: "endpoint" as const,
      protocol: "http" as const,
      method,
      path,
      ...within,
    }))
  })
}

// Only a name the module could bind is an app or a router the route is registered on.
function receiverOf(name: string, leaf: string): string | null {
  const root = name.slice(0, name.length - leaf.length - 1)
  const valid = root.length > 0 && !root.includes(".") && root !== "this"
  return valid && root !== COMPUTED_TARGET_SEGMENT ? root : null
}

/** A route with a path among its own that the source does not spell declares none of them. */
function routePaths(at: readonly (string | null)[]): string[] {
  const written = at.filter((path) => path !== null)
  if (written.length < at.length) return []
  return written.flatMap((path) => routePathOfPattern([path]) ?? [])
}

function mountPaths(at: readonly (string | null)[]): string[] {
  const paths = at.map((path) =>
    path === null ? UNSAID_PREFIX : (routePathOfPattern([path]) ?? UNSAID_PREFIX),
  )
  return [...new Set(paths)]
}
