import { nextFileName, routedSegment, routingStart, withinProject } from "./project"

/** What a file under `pages/` is to Next.js. */
export const PAGES_ROUTER_ROLES = [
  "page",
  "api-route",
  "app",
  "document",
  "error",
  "not-found",
] as const

export type PagesRouterRole = (typeof PAGES_ROUTER_ROLES)[number]

export type PagesRouterFile = {
  readonly role: PagesRouterRole
  /**
   * Whether a request reaches the file at a path of its own: every file but `_app`, `_document`
   * and `_error` directly in `pages/`, which load data only through `getInitialProps`.
   */
  readonly routed: boolean
}

/** The names directly in `pages/` that Next.js gives a role of its own. */
const SPECIAL_FILES: ReadonlyMap<string, PagesRouterRole> = new Map([
  ["_app", "app"],
  ["_document", "document"],
  ["_error", "error"],
  ["404", "not-found"],
  ["500", "error"],
])

const UNROUTED_FILES: ReadonlySet<string> = new Set(["_app", "_document", "_error"])

/**
 * A file of the Pages Router: any file Next.js reads by its extension under the `pages/` or
 * `src/pages/` directly in the Next.js project at `project`, a workspace-relative directory (`.`
 * for the workspace root). Every file there is routed, so its role is its place: `pages/api.*` and
 * `pages/api/**` serve API routes, and a few names directly in `pages/` are Next.js's own.
 */
export function recognizePagesRouterFile(path: string, project = "."): PagesRouterFile | null {
  const segments = path.split("/")
  const base = withinProject(segments, project)
  if (base === null) return null
  const name = nextFileName(segments.at(-1))
  if (name === null) return null
  const start = routingStart(segments, base, "pages")
  if (start === null) return null
  const directories = segments.slice(start, -1)
  if (directories.length > 0) {
    return { role: directories[0] === "api" ? "api-route" : "page", routed: true }
  }
  if (name === "api") return { role: "api-route", routed: true }
  return { role: SPECIAL_FILES.get(name) ?? "page", routed: !UNROUTED_FILES.has(name) }
}

/**
 * The path a request reaches a Pages Router file at, in the one form routes are declared in: its
 * directories and its name, `index` spelling none. `null` for a file no request reaches by a path
 * of its own.
 */
export function pagesRoutedPathOf(path: string, project = "."): string | null {
  const file = recognizePagesRouterFile(path, project)
  if (file === null || !file.routed) return null
  const segments = path.split("/")
  const start = routingStart(segments, withinProject(segments, project) ?? 0, "pages")
  const name = nextFileName(segments.at(-1))
  if (start === null || name === null) return null
  const routed = [...segments.slice(start, -1), ...(name === "index" ? [] : [name])]
  return `/${routed.map(routedSegment).join("/")}`
}
