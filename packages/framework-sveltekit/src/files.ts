import { projectRoot } from "@aburi/core"
import type { FrameworkClassifyContext } from "@aburi/types"

/** A module of the routes directory, by its file name. */
export type RouteModule = "server" | "page" | "page-server" | "layout" | "layout-server"

/** A hooks module: the server's, the browser's, or the one both run. */
export type HooksModule = "server-hooks" | "client-hooks" | "universal-hooks"

export type SvelteKitFile =
  | { readonly kind: "route"; readonly module: RouteModule; readonly path: string }
  | { readonly kind: "hooks"; readonly module: HooksModule }

/** What SvelteKit reads as a module: `moduleExtensions` as it ships. */
export const MODULE_EXTENSIONS: readonly string[] = [".js", ".ts"]

const ROUTE_MODULES: ReadonlyMap<string, RouteModule> = new Map([
  ["+server", "server"],
  ["+page", "page"],
  ["+page.server", "page-server"],
  ["+layout", "layout"],
  ["+layout.server", "layout-server"],
])

const HOOKS_MODULES: ReadonlyMap<string, HooksModule> = new Map([
  ["hooks.server", "server-hooks"],
  ["hooks.client", "client-hooks"],
  ["hooks", "universal-hooks"],
])

/** The directory of the SvelteKit project a file belongs to, workspace-relative (`.` for the root). */
export function projectDirectory(
  ctx: Pick<FrameworkClassifyContext, "component" | "nearestPackage">,
): string {
  return projectRoot(ctx.component, ctx.nearestPackage, ["src"])
}

/**
 * A module SvelteKit reads in the project at `project`: a route module under `src/routes`, or a
 * hooks module, `src/hooks.server.ts` or `src/hooks.server/index.ts` and the like.
 */
export function recognizeSvelteKitFile(path: string, project: string): SvelteKitFile | null {
  const relative = projectRelative(path, project)
  if (relative === null) return null
  const segments = relative.split("/")
  if (segments[0] !== "src") return null
  const name = moduleName(segments.at(-1) ?? "")
  if (name === null) return null
  if (segments[1] === "routes" && segments.length > 2) {
    const module = ROUTE_MODULES.get(name)
    return module === undefined
      ? null
      : { kind: "route", module, path: routePath(segments.slice(2, -1)) }
  }
  const entry =
    segments.length === 2 ? name : segments.length === 3 && name === "index" ? segments[1] : null
  const module = entry === null || entry === undefined ? undefined : HOOKS_MODULES.get(entry)
  return module === undefined ? null : { kind: "hooks", module }
}

/**
 * The URL path the route at `directories` under `src/routes` serves, as SvelteKit writes a route's
 * parameters (`/blog/[slug]`, `/[[lang]]/about`, `/files/[...path]`): a group's directory is no
 * segment, and an `[x+nn]` or `[u+nnnn]` escape is the character it stands for.
 */
export function routePath(directories: readonly string[]): string {
  const segments = directories.filter((directory) => !GROUP.test(directory)).map(decodeEscapes)
  return `/${segments.join("/")}`
}

const REST = /^\[\.{3}([^[\]=]+)(?:=[^[\]]+)?]$/
const OPTIONAL = /^\[\[([^[\]=]+)(?:=[^[\]]+)?]]$/
const PARAMETER = /^\[([^[\]=]+)(?:=[^[\]]+)?]$/
const NOT_LITERAL = /[/{}*?#]/

/**
 * Each path a request reaches the route module at, in the form routes are declared in: two for an
 * optional parameter, with it and without. A matcher is left out, `[id=integer]` being `{id}`. None
 * for a route that form cannot say, as one holding a parameter beside text in one segment.
 */
export function servedPaths(path: string, project: string): string[] {
  const directories = projectRelative(path, project)?.split("/").slice(2, -1) ?? []
  const routed = directories.filter((directory) => !GROUP.test(directory))
  let paths = [""]
  for (const [index, directory] of routed.entries()) {
    const segment = servedSegment(directory, index === routed.length - 1)
    if (segment === null) return []
    const extended = paths.map((path) => `${path}/${segment}`)
    paths = OPTIONAL.test(directory) ? [...paths, ...extended] : extended
  }
  return paths.map((path) => (path === "" ? "/" : path))
}

function servedSegment(directory: string, last: boolean): string | null {
  const rest = REST.exec(directory)
  if (rest !== null) return last ? `{${rest[1]}...}` : null
  const parameter = OPTIONAL.exec(directory) ?? PARAMETER.exec(directory)
  if (parameter !== null && !ESCAPED.test(directory)) return `{${parameter[1]}}`
  if (directory.replace(ESCAPE, "").includes("[")) return null
  const literal = decodeEscapes(directory)
  return NOT_LITERAL.test(literal) || literal === "." || literal === ".." ? null : literal
}

const GROUP = /^\([^)]+\)$/

const ESCAPE = /\[[ux]\+([^\]]+)\]/g

/** A segment that is one escape and nothing else reads as a parameter's brackets do. */
const ESCAPED = /^\[[ux]\+/

function decodeEscapes(segment: string): string {
  return segment.replace(ESCAPE, (written, codes: string) => {
    const points = codes.split("-").map((code) => Number.parseInt(code, 16))
    // SvelteKit refuses a route whose escape names no character; such a file serves nothing.
    return points.every((point) => Number.isInteger(point) && point <= MAX_CODE_POINT)
      ? String.fromCodePoint(...points)
      : written
  })
}

const MAX_CODE_POINT = 0x10ffff

function projectRelative(path: string, project: string): string | null {
  if (project === ".") return path
  return path.startsWith(`${project}/`) ? path.slice(project.length + 1) : null
}

function moduleName(file: string): string | null {
  const extension = MODULE_EXTENSIONS.find((candidate) => file.endsWith(candidate))
  return extension === undefined ? null : file.slice(0, -extension.length)
}
