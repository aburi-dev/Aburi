import { projectRoot } from "@aburi/core"
import type { FrameworkClassifyContext } from "@aburi/types"

/**
 * Where the scanned directories lie: a Nuxt app's `server/` and each local layer's
 * `layers/<name>/server/`, or a Nitro project's `server/` or its own root, as `srcDir` or
 * `serverDir` place it.
 */
export type NitroLayout = "nuxt" | "nitro"

export interface NitroRoute {
  readonly kind: "route"
  /** The route Nitro registers, in Nitro 2's spelling (`/api/users/:id`, `/files/**:path`). */
  readonly path: string
  /** The path in the one form routes are declared in, or null where that form cannot say it. */
  readonly declared: string | null
  /** The request method a `.get` / `.post` / … suffix restricts the handler to, upper-cased. */
  readonly method: string | null
  readonly websocket: boolean
  /** The build a `.dev`, `.prod` or `.prerender` suffix registers the handler in. */
  readonly env: string | null
}

export type NitroFile = NitroRoute | { readonly kind: "middleware" }

const EXTENSIONS: ReadonlySet<string> = new Set([
  "js",
  "mjs",
  "cjs",
  "ts",
  "mts",
  "cts",
  "tsx",
  "jsx",
])

/** nitropack 2's method suffixes, which Nuxt runs on; Nitro 3 adds `query`. */
const METHOD_SUFFIXES: ReadonlySet<string> = new Set([
  "connect",
  "delete",
  "get",
  "head",
  "options",
  "patch",
  "post",
  "put",
  "trace",
])

/** Nitro 3's alone: a Nuxt app, on nitropack 2, registers `report.query.ts` at `/report.query`. */
const NITRO_3_METHOD_SUFFIX = "query"

const WEBSOCKET_SUFFIX = "ws"

const ENV_SUFFIXES: ReadonlySet<string> = new Set(["dev", "prod", "prerender"])

/**
 * Nuxt (through its default `ignore`) and Nitro 3 do not register a test or a declaration file;
 * standalone Nitro 2 does, but such a file is written to test the routes, not to serve one.
 */
const UNSCANNED_SUFFIXES: ReadonlySet<string> = new Set(["test", "spec", "d"])

const ROUTE_PREFIXES: ReadonlyMap<string, string> = new Map([
  ["api", "/api"],
  ["routes", "/"],
])

const MIDDLEWARE_DIRECTORY = "middleware"

/** The directories a Nitro project's scanned directories lie under or are. */
const CONVENTIONS: readonly string[] = ["server", "layers", "api", "routes", "middleware"]

/** The directory a file's scan paths are relative to, workspace-relative. */
export function projectDirectory(ctx: FrameworkClassifyContext): string {
  return projectRoot(ctx.component, ctx.nearestPackage, CONVENTIONS)
}

/** A server route or server middleware of the project at `project`, a workspace-relative directory. */
export function recognizeNitroFile(
  path: string,
  project: string,
  layout: NitroLayout,
): NitroFile | null {
  const segments = withinProject(path.split("/"), project)
  if (segments === null) return null
  for (const start of scanDirectoryEnds(segments, layout)) {
    const directory = segments[start]
    const rest = segments.slice(start + 1)
    if (directory === undefined || rest.length === 0) continue
    const name = scannedName(rest.join("/"))
    if (name === null) return null
    if (directory === MIDDLEWARE_DIRECTORY) return { kind: "middleware" }
    const prefix = ROUTE_PREFIXES.get(directory)
    if (prefix !== undefined) return routeFile(name, prefix, layout)
  }
  return null
}

function withinProject(segments: readonly string[], project: string): readonly string[] | null {
  if (project === ".") return segments
  const base = project.split("/")
  const inside = base.every((segment, index) => segments[index] === segment)
  return inside && segments.length > base.length ? segments.slice(base.length) : null
}

/** Where each scanned directory's own subdirectories (`api`, `routes`, `middleware`) begin. */
function scanDirectoryEnds(segments: readonly string[], layout: NitroLayout): number[] {
  const ends: number[] = []
  if (segments[0] === "server") ends.push(1)
  if (layout === "nuxt" && segments[0] === "layers" && segments[2] === "server") ends.push(3)
  if (layout === "nitro") ends.push(0)
  return ends
}

/** The path without its extension, for a file Nitro scans. */
function scannedName(relative: string): string | null {
  const dot = relative.lastIndexOf(".")
  if (dot <= relative.lastIndexOf("/") + 1) return null
  if (!EXTENSIONS.has(relative.slice(dot + 1))) return null
  const name = relative.slice(0, dot)
  const suffix = lastSuffix(name)
  return suffix !== null && UNSCANNED_SUFFIXES.has(suffix) ? null : name
}

/**
 * A Nuxt app runs on nitropack 2, which reads neither `.query` nor `.ws`; for a Nitro project the
 * version is not known, so both are read as Nitro 3 reads them.
 */
function routeFile(scanned: string, prefix: string, layout: NitroLayout): NitroFile {
  let name = scanned
  const env = lastSuffix(name)
  const inEnv = env !== null && ENV_SUFFIXES.has(env)
  if (inEnv) name = name.slice(0, -env.length - 1)
  const suffix = lastSuffix(name)
  const nitro3 = layout === "nitro"
  const method =
    suffix !== null && (METHOD_SUFFIXES.has(suffix) || (nitro3 && suffix === NITRO_3_METHOD_SUFFIX))
      ? suffix
      : null
  const websocket = nitro3 && suffix === WEBSOCKET_SUFFIX
  if (method !== null || websocket) name = name.slice(0, -(suffix?.length ?? 0) - 1)
  return {
    kind: "route",
    path: routePath(name, prefix),
    declared: declaredPath(name, prefix),
    method: method === null ? null : method.toUpperCase(),
    websocket,
    env: inEnv ? env : null,
  }
}

const LAST_SUFFIX = /(?<=[^/])\.([a-z]+)$/

function lastSuffix(name: string): string | null {
  return LAST_SUFFIX.exec(name)?.[1] ?? null
}

const PARAMETER = /^\[([^.:*{}[\]]+)]$/
const CATCH_ALL = /^\[\.{3}([^:*{}[\]]*)]$/
const NOT_LITERAL = /[:*{}?#[\]]/

/**
 * Read from the scanned name, whose brackets say where a parameter ends: `[id]-details` and
 * `[id-details]` are both `:id-details` to `routePath`. A segment that holds a parameter beside
 * text is no parameter, and a catch-all is one only as the last.
 */
function declaredPath(name: string, prefix: string): string | null {
  const segments = underPrefix(withoutGroups(name), prefix).split("/").slice(1)
  const declared = segments.map((segment, index) => {
    const parameter = PARAMETER.exec(segment)
    if (parameter !== null) return `{${parameter[1]}}`
    const rest = CATCH_ALL.exec(segment)
    if (rest !== null) return index === segments.length - 1 ? `{${rest[1]}...}` : null
    return NOT_LITERAL.test(segment) || segment === "." || segment === ".." ? null : segment
  })
  return declared.includes(null) ? null : `/${declared.join("/")}`
}

/** Nitro's route for a scanned name: groups dropped, `[...]`, `[...x]` and `[x]` as rou3 writes them. */
export function routePath(name: string, prefix: string): string {
  const route = withoutGroups(name)
    .replace(/\[\.{3}]/g, "**")
    .replace(/\[\.{3}([^\]]+)]/g, "**:$1")
    .replace(/\[([^/\]]+)]/g, ":$1")
  return underPrefix(route, prefix)
}

function withoutGroups(name: string): string {
  return name.replace(/\(([^(/\\]+)\)[/\\]/g, "")
}

function underPrefix(route: string, prefix: string): string {
  const joined = `${prefix.replace(/\/+$/, "")}/${route}`.replace(/\/+$/, "")
  return joined.replace(/\/index$/, "") || "/"
}
