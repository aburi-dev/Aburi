/** The directories Next.js reads routes from, directly in the project or in its `src/`. */
export type RouterDirectory = "app" | "pages"

const ROUTER_DIRECTORIES: readonly RouterDirectory[] = ["app", "pages"]

const NEXT_FILE_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".tsx", ".js", ".jsx"])

/**
 * The directory of the Next.js project a file lies in, from the root of the file's Component (`.`
 * for the workspace root, and for a file no Component holds) and the directory of the nearest
 * `package.json` at or above it. The package's directory is the project where it lies at or below
 * the root, or where the root lies inside one of its router directories. Else the project lies
 * above the `src/app` or `src/pages` the root is in, or, when the package lies above, is the parent
 * of a root named `app` or `pages`; else it is the root.
 */
export function nextProjectDirectory(componentRoot: string, packageRoot: string | null): string {
  const root = segmentsOf(componentRoot)
  const pkg = packageRoot === null ? null : segmentsOf(packageRoot)
  if (packageRoot !== null && pkg !== null) {
    if (startsWith(pkg, root)) return packageRoot
    if (
      startsWith(root, pkg) &&
      ROUTER_DIRECTORIES.some((d) => routingStart(root, pkg.length, d) !== null)
    ) {
      return packageRoot
    }
  }
  for (let index = root.length - 2; index >= 0; index--) {
    if (root[index] === "src" && isRouterDirectory(root[index + 1])) {
      return joinSegments(root.slice(0, index))
    }
  }
  if (pkg !== null && startsWith(root, pkg) && isRouterDirectory(root.at(-1))) {
    return joinSegments(root.slice(0, -1))
  }
  return componentRoot
}

function isRouterDirectory(segment: string | undefined): segment is RouterDirectory {
  return (ROUTER_DIRECTORIES as readonly (string | undefined)[]).includes(segment)
}

/** How many of `segments` the project directory spans, when they lie under it. */
export function withinProject(segments: readonly string[], project: string): number | null {
  const projectSegments = segmentsOf(project)
  return startsWith(segments.slice(0, -1), projectSegments) ? projectSegments.length : null
}

/** Where the routed directories begin in `segments`, past the project's `base` of them. */
export function routingStart(
  segments: readonly string[],
  base: number,
  directory: RouterDirectory,
): number | null {
  if (segments[base] === directory) return base + 1
  if (segments[base] === "src" && segments[base + 1] === directory) return base + 2
  return null
}

/**
 * A routed directory or file name in the form routes are declared in: `[id]` is `{id}`,
 * `[[...slug]]` is `{slug...}`, `[...slug]`, which takes one segment at least, `{slug}/{...}`, and
 * `%5F` is a routed `_`.
 */
export function routedSegment(name: string): string {
  const optionalCatchAll = /^\[\[\.\.\.(.+)\]\]$/.exec(name)
  if (optionalCatchAll !== null) return `{${optionalCatchAll[1]}...}`
  const catchAll = /^\[\.\.\.(.+)\]$/.exec(name)
  if (catchAll !== null) return `{${catchAll[1]}}/{...}`
  const dynamic = /^\[(.+)\]$/.exec(name)
  if (dynamic !== null) return `{${dynamic[1]}}`
  return name.replace(/^%5F/i, "_")
}

/** The name of a file Next.js reads by its extension, which is all of it before the last `.`. */
export function nextFileName(lastSegment: string | undefined): string | null {
  if (lastSegment === undefined) return null
  const dot = lastSegment.lastIndexOf(".")
  if (dot < 0) return null
  // Next.js matches the base name case-sensitively: `app/Page.tsx` is no page, and
  // `pages/Index.tsx` serves `/Index`.
  const ext = lastSegment.slice(dot).toLowerCase()
  return NEXT_FILE_EXTENSIONS.has(ext) ? lastSegment.slice(0, dot) : null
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
