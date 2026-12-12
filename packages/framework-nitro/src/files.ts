import type { FrameworkClassifyContext } from "@aburi/types"

/**
 * Where the scanned directories lie: a Nuxt app's `server/` and each local layer's
 * `layers/<name>/server/`, or a Nitro project's `server/` or its own root, as `srcDir` or
 * `serverDir` place it.
 */
export type NitroLayout = "nuxt" | "nitro"

export type NitroFile =
  | {
      readonly kind: "route"
      /** The route Nitro registers, written as it writes one (`/api/users/:id`, `/files/**:path`). */
      readonly path: string
      /** The request method a `.get` / `.post` / … suffix restricts the handler to, upper-cased. */
      readonly method: string | null
      readonly websocket: boolean
      /** The build a `.dev`, `.prod` or `.prerender` suffix registers the handler in. */
      readonly env: string | null
    }
  | { readonly kind: "middleware" }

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

const METHOD_SUFFIXES: ReadonlySet<string> = new Set([
  "connect",
  "delete",
  "get",
  "head",
  "options",
  "patch",
  "post",
  "put",
  "query",
  "trace",
])

const WEBSOCKET_SUFFIX = "ws"

const ENV_SUFFIXES: ReadonlySet<string> = new Set(["dev", "prod", "prerender"])

/** Nitro does not register a test or a declaration file it finds in a scanned directory. */
const UNSCANNED_SUFFIXES: ReadonlySet<string> = new Set(["test", "spec", "d"])

const ROUTE_PREFIXES: ReadonlyMap<string, string> = new Map([
  ["api", "/api"],
  ["routes", "/"],
])

const MIDDLEWARE_DIRECTORY = "middleware"

/** The directory a file's scan paths are relative to: its nearest package, else its Component. */
export function projectDirectory(ctx: FrameworkClassifyContext): string {
  return ctx.nearestPackage?.root ?? ctx.component?.root ?? "."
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
    if (prefix !== undefined) return routeFile(name, prefix)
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

function routeFile(scanned: string, prefix: string): NitroFile {
  let name = scanned
  const env = lastSuffix(name)
  const inEnv = env !== null && ENV_SUFFIXES.has(env)
  if (inEnv) name = name.slice(0, -env.length - 1)
  const method = lastSuffix(name)
  const restricted = method !== null && (METHOD_SUFFIXES.has(method) || method === WEBSOCKET_SUFFIX)
  if (restricted) name = name.slice(0, -method.length - 1)
  return {
    kind: "route",
    path: routePath(name, prefix),
    method: restricted && method !== WEBSOCKET_SUFFIX ? method.toUpperCase() : null,
    websocket: restricted && method === WEBSOCKET_SUFFIX,
    env: inEnv ? env : null,
  }
}

const LAST_SUFFIX = /(?<=[^/])\.([a-z]+)$/

function lastSuffix(name: string): string | null {
  return LAST_SUFFIX.exec(name)?.[1] ?? null
}

/** Nitro's route for a scanned name: groups dropped, `[...]`, `[...x]` and `[x]` as rou3 writes them. */
export function routePath(name: string, prefix: string): string {
  const route = name
    .replace(/\(([^(/\\]+)\)[/\\]/g, "")
    .replace(/\[\.{3}]/g, "**")
    .replace(/\[\.{3}([^\]]+)]/g, "**:$1")
    .replace(/\[([^/\]]+)]/g, ":$1")
  const joined = `${prefix.replace(/\/+$/, "")}/${route}`.replace(/\/+$/, "")
  return joined.replace(/\/index$/, "") || "/"
}
