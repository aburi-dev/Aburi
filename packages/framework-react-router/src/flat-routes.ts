/** The extensions a module under a file-route directory is a route by; Markdown routes are no language's. */
export const FILE_ROUTE_EXTENSIONS: readonly string[] = [".js", ".jsx", ".ts", ".tsx"]

/** Where the file routes are, relative to the app directory, and the files under it that are none. */
export interface FileRouteDirectory {
  readonly directory: string
  /** Matched against the path relative to the app directory: a file's, or a folder route's folder. */
  readonly ignored: readonly RegExp[]
}

/** A route as the file conventions make one: its URL path, and whether it is an index route. */
export interface FileRoute {
  readonly path: string
  readonly index: boolean
  /** A layout that adds no segment, named with a leading `_`. */
  readonly pathless: boolean
}

/** Dotfiles are never routes, whatever else the config ignores. */
export const ALWAYS_IGNORED: readonly string[] = ["**/.*"]

/**
 * The route a file under `routes.directory` is by the file conventions: a module directly in it, or
 * a `route` or `index` module in a folder directly in it, the folder naming the route. Null for any
 * other file, an ignored one, and one whose name React Router refuses.
 */
export function fileRouteOf(relative: string, routes: FileRouteDirectory): FileRoute | null {
  if (!relative.startsWith(`${routes.directory}/`)) return null
  const parts = relative.slice(routes.directory.length + 1).split("/")
  const [first, second] = parts
  if (first === undefined) return null
  if (parts.length === 1) {
    const id = routeModuleName(first)
    if (id === null || isIgnored(relative, routes)) return null
    return routeFor(id)
  }
  if (parts.length === 2 && second !== undefined) {
    const name = routeModuleName(second)
    if (name !== "route" && name !== "index") return null
    if (isIgnored(`${routes.directory}/${first}`, routes)) return null
    return routeFor(first)
  }
  return null
}

function routeModuleName(file: string): string | null {
  const extension = FILE_ROUTE_EXTENSIONS.find((candidate) => file.endsWith(candidate))
  return extension === undefined ? null : file.slice(0, -extension.length)
}

function isIgnored(relative: string, routes: FileRouteDirectory): boolean {
  return routes.ignored.some((pattern) => pattern.test(relative))
}

function routeFor(id: string): FileRoute | null {
  const segments = routeSegments(id)
  if (segments === null) return null
  const last = segments.at(-1)?.raw
  const index = last === "_index"
  const written = index ? segments.slice(0, -1) : segments
  const path: string[] = []
  for (const { segment, raw } of written) {
    if (segment.startsWith("_") && raw.startsWith("_")) continue
    path.push(segment.endsWith("_") && raw.endsWith("_") ? segment.slice(0, -1) : segment)
  }
  return {
    path: `/${path.join("/")}`,
    index,
    pathless: !index && last !== undefined && last.startsWith("_"),
  }
}

interface Segment {
  /** As it reads in the URL pattern: `:city`, `*`, `lang?`. */
  readonly segment: string
  /** As the file name writes it. */
  readonly raw: string
}

type State = "normal" | "escape" | "optional" | "optional-escape"

/**
 * The segments of a file route's name, read as `@react-router/fs-routes` reads them: `.` separates
 * segments, a leading `$` makes a parameter or, alone at the end, a splat, `( )` makes a segment
 * optional and `[ ]` writes its characters as they are. Null for a name it refuses.
 */
function routeSegments(id: string): Segment[] | null {
  const segments: Segment[] = []
  let segment = ""
  let raw = ""
  let state: State = "normal"
  const push = (): boolean => {
    if (segment === "") return true
    if (raw.includes("*") || raw.includes(":") || raw.includes("/")) return false
    segments.push({ segment, raw })
    segment = ""
    raw = ""
    return true
  }
  for (let index = 0; index < id.length; index++) {
    const char = id.charAt(index)
    const last = index === id.length - 1
    if (state === "escape" || state === "optional-escape") {
      raw += char
      if (char === "]") state = state === "escape" ? "normal" : "optional"
      else segment += char
      continue
    }
    if (state === "normal" && (char === "." || char === "/" || char === "\\")) {
      if (!push()) return null
      segment = ""
      raw = ""
      continue
    }
    if (char === "[") {
      state = state === "normal" ? "escape" : "optional-escape"
      raw += char
      continue
    }
    if (state === "normal" && char === "(") {
      state = "optional"
      raw += char
      continue
    }
    if (state === "optional" && char === ")") {
      segment += "?"
      raw += char
      state = "normal"
      continue
    }
    if (segment === "" && char === "$") {
      segment += last ? "*" : ":"
      raw += char
      continue
    }
    segment += char
    raw += char
  }
  return push() ? segments : null
}

/**
 * A glob of `ignoredRouteFiles` as a pattern over a path: `**` crosses folders, `*` and `?` stay
 * within one, `{a,b}` is either; any other character is itself. Null for a brace left open.
 */
export function globPattern(glob: string): RegExp | null {
  let pattern = ""
  let braces = 0
  for (let index = 0; index < glob.length; index++) {
    const char = glob.charAt(index)
    if (char === "*" && glob.charAt(index + 1) === "*") {
      const slash = glob.charAt(index + 2) === "/"
      pattern += slash ? "(?:.*/)?" : ".*"
      index += slash ? 2 : 1
    } else if (char === "*") pattern += "[^/]*"
    else if (char === "?") pattern += "[^/]"
    else if (char === "{") {
      braces++
      pattern += "(?:"
    } else if (char === "}" && braces > 0) {
      braces--
      pattern += ")"
    } else if (char === "," && braces > 0) pattern += "|"
    else pattern += char.replace(/[.+^$()|[\]\\{}]/g, "\\$&")
  }
  return braces === 0 ? new RegExp(`^${pattern}$`) : null
}
