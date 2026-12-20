import { nextFileName, routedSegment, routingStart, withinProject } from "./project"

const INTERCEPTING = /^\(\.{1,3}\)/
const ROUTE_GROUP = /^\(.*\)$/

export type AppRouterRole =
  | "page"
  | "layout"
  | "template"
  | "loading"
  | "error"
  | "not-found"
  | "route"

export const NEXT_APP_ROUTER_ROLES: ReadonlyMap<string, AppRouterRole> = new Map([
  ["page", "page"],
  ["layout", "layout"],
  ["template", "template"],
  ["loading", "loading"],
  ["error", "error"],
  ["not-found", "not-found"],
  ["route", "route"],
])

export type AppRouterFile = { readonly role: AppRouterRole }

/**
 * A file of the App Router: a special file name under the `app/` or `src/app/` directly in the
 * Next.js project at `project`, a workspace-relative directory (`.` for the workspace root).
 */
export function recognizeAppRouterFile(path: string, project = "."): AppRouterFile | null {
  const segments = path.split("/")
  const base = withinProject(segments, project)
  if (base === null) return null
  const name = nextFileName(segments.at(-1))
  if (name === null) return null
  const role = NEXT_APP_ROUTER_ROLES.get(name)
  if (role === undefined) return null

  const start = routingStart(segments, base, "app")
  if (start === null) return null
  // A `_folder` opts itself and everything under it out of routing; `%5F` is a routed `_`.
  if (segments.slice(start, -1).some((directory) => directory.startsWith("_"))) return null
  return { role }
}

/**
 * The path a request reaches an App Router file's directory at, in the one form routes are declared
 * in. A route group and a parallel route's slot spell no segment; `null` for a file Next.js does not
 * route, and for one an intercepting route holds, which no request reaches by its own path.
 */
export function routedPathOf(path: string, project = "."): string | null {
  if (recognizeAppRouterFile(path, project) === null) return null
  const segments = path.split("/")
  const start = routingStart(segments, withinProject(segments, project) ?? 0, "app")
  if (start === null) return null
  const routed: string[] = []
  for (const directory of segments.slice(start, -1)) {
    if (INTERCEPTING.test(directory)) return null
    if (directory.startsWith("@") || ROUTE_GROUP.test(directory)) continue
    routed.push(routedSegment(directory))
  }
  return `/${routed.join("/")}`
}

/** What Next.js runs ahead of every matched request, and the export it calls there. */
export type MiddlewareFile = { readonly export: "middleware" | "proxy" }

/**
 * `middleware.{ts,tsx,js,jsx}`, or `proxy` as Next.js 16 renames it, directly in the Next.js
 * project at `project` or in its `src/`.
 */
export function recognizeMiddlewareFile(path: string, project = "."): MiddlewareFile | null {
  const segments = path.split("/")
  const base = withinProject(segments, project)
  if (base === null) return null
  const name = nextFileName(segments.at(-1))
  if (name !== "middleware" && name !== "proxy") return null
  const directories = segments.slice(base, -1)
  if (directories.length === 0 || (directories.length === 1 && directories[0] === "src")) {
    return { export: name }
  }
  return null
}
