import { nextFileName, routedSegment, routingStart, withinProject } from "./project"

/** What a file under `pages/` is to Next.js. */
export type PagesRouterRole = "page" | "api-route" | "app" | "document" | "error" | "not-found"

export type PagesRouterFile = { readonly role: PagesRouterRole }

/** The files directly in `pages/` that Next.js reads as its own, not as the page at their path. */
const SPECIAL_FILES: ReadonlyMap<string, PagesRouterRole> = new Map([
  ["_app", "app"],
  ["_document", "document"],
  ["_error", "error"],
  ["404", "not-found"],
  ["500", "error"],
])

/** The exports and statics Next.js calls on the server to give a page its props. */
export type NextDataFunction =
  | "getServerSideProps"
  | "getStaticProps"
  | "getStaticPaths"
  | "getInitialProps"

export const NEXT_DATA_FUNCTIONS: ReadonlySet<NextDataFunction> = new Set<NextDataFunction>([
  "getServerSideProps",
  "getStaticProps",
  "getStaticPaths",
  "getInitialProps",
])

/**
 * A file of the Pages Router: any file Next.js reads by its extension under the `pages/` or
 * `src/pages/` directly in the Next.js project at `project`, a workspace-relative directory (`.`
 * for the workspace root). Every file there is routed, so its role is its place: `pages/api/**`
 * serves API routes, and a few names directly in `pages/` are Next.js's own.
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
  if (directories[0] === "api") return { role: "api-route" }
  const special = directories.length === 0 ? SPECIAL_FILES.get(name) : undefined
  return { role: special ?? "page" }
}

/**
 * The path a request reaches a Pages Router file at, in the one form routes are declared in: its
 * directories and its name, `index` spelling none. `null` for `_app`, `_document` and `_error`,
 * which no request reaches by a path of their own.
 */
export function pagesRoutedPathOf(path: string, project = "."): string | null {
  const file = recognizePagesRouterFile(path, project)
  if (file === null || file.role === "app" || file.role === "document") return null
  const segments = path.split("/")
  const start = routingStart(segments, withinProject(segments, project) ?? 0, "pages")
  const name = nextFileName(segments.at(-1))
  if (start === null || name === null || (file.role === "error" && name === "_error")) return null
  const routed = [...segments.slice(start, -1), ...(name === "index" ? [] : [name])]
  return `/${routed.map(routedSegment).join("/")}`
}
