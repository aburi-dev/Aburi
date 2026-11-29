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

const NEXT_APP_ROUTER_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".tsx", ".js", ".jsx"])

export type AppRouterFile = { readonly role: AppRouterRole }

/**
 * The directory of the Next.js project a file lies in, from the root of the file's Component (`.`
 * for the workspace root, and for a file no Component holds) and the directory of the nearest
 * `package.json` at or above it. The package's directory is the project where it lies at or below
 * the root, or where the root lies inside its App Router directory. Else the project lies above the
 * `src/app` the root is in, or, when the package lies above, is the parent of a root named `app`;
 * else it is the root.
 */
export function nextProjectDirectory(componentRoot: string, packageRoot: string | null): string {
  const root = segmentsOf(componentRoot)
  const pkg = packageRoot === null ? null : segmentsOf(packageRoot)
  if (packageRoot !== null && pkg !== null) {
    if (startsWith(pkg, root)) return packageRoot
    if (startsWith(root, pkg) && routingStart(root, pkg.length) !== null) return packageRoot
  }
  for (let index = root.length - 2; index >= 0; index--) {
    if (root[index] === "src" && root[index + 1] === "app")
      return joinSegments(root.slice(0, index))
  }
  if (pkg !== null && startsWith(root, pkg) && root.at(-1) === "app") {
    return joinSegments(root.slice(0, -1))
  }
  return componentRoot
}

/**
 * A file of the App Router: a special file name under the `app/` or `src/app/` directly in the
 * Next.js project at `project`, a workspace-relative directory (`.` for the workspace root).
 */
export function recognizeAppRouterFile(path: string, project = "."): AppRouterFile | null {
  const segments = path.split("/")
  const base = withinProject(segments, project)
  if (base === null) return null
  const name = specialFileName(segments.at(-1))
  if (name === null) return null
  const role = NEXT_APP_ROUTER_ROLES.get(name)
  if (role === undefined) return null

  const start = routingStart(segments, base)
  if (start === null) return null
  // A `_folder` opts itself and everything under it out of routing; `%5F` is a routed `_`.
  if (segments.slice(start, -1).some((directory) => directory.startsWith("_"))) return null
  return { role }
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
  const name = specialFileName(segments.at(-1))
  if (name !== "middleware" && name !== "proxy") return null
  const directories = segments.slice(base, -1)
  if (directories.length === 0 || (directories.length === 1 && directories[0] === "src")) {
    return { export: name }
  }
  return null
}

/** How many of `segments` the project directory spans, when they lie under it. */
function withinProject(segments: readonly string[], project: string): number | null {
  const projectSegments = segmentsOf(project)
  return startsWith(segments.slice(0, -1), projectSegments) ? projectSegments.length : null
}

/** Where the routed directories begin in `segments`, past the project's `base` of them. */
function routingStart(segments: readonly string[], base: number): number | null {
  if (segments[base] === "app") return base + 1
  if (segments[base] === "src" && segments[base + 1] === "app") return base + 2
  return null
}

function segmentsOf(directory: string): string[] {
  return directory === "." ? [] : directory.split("/")
}

function joinSegments(segments: readonly string[]): string {
  return segments.length === 0 ? "." : segments.join("/")
}

function startsWith(segments: readonly string[], prefix: readonly string[]): boolean {
  return (
    prefix.length <= segments.length &&
    prefix.every((segment, index) => segments[index] === segment)
  )
}

function specialFileName(lastSegment: string | undefined): string | null {
  if (lastSegment === undefined) return null
  const dot = lastSegment.lastIndexOf(".")
  if (dot < 0) return null
  // The base name stays case-sensitive: the runtime treats `Page.tsx` as a colocated component.
  const ext = lastSegment.slice(dot).toLowerCase()
  return NEXT_APP_ROUTER_EXTENSIONS.has(ext) ? lastSegment.slice(0, dot) : null
}
