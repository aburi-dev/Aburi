import { COMPUTED_TARGET_SEGMENT, type DeclaredProtocol } from "@aburi/types"

/** Any method, and over HTTP a prefix a file does not say or a run of substitutions. */
export const ANY = "*"

const HTTP_METHOD = /^[A-Za-z][A-Za-z0-9-]*$/
const TRPC_METHODS: ReadonlySet<string> = new Set(["query", "mutation", "subscription"])

export function isEndpointMethod(protocol: DeclaredProtocol, method: string): boolean {
  if (method === ANY) return true
  return protocol === "http" ? HTTP_METHOD.test(method) : TRPC_METHODS.has(method)
}

/**
 * An HTTP path as the matcher reads it: whether a prefix the file does not say leads it, and its
 * segments, empty ones dropped as a router drops them.
 */
export interface HttpPath {
  readonly unknownPrefix: boolean
  readonly segments: readonly string[]
}

const PARAMETER = /^\{([^{}/]*)\}$/
const REST_SUFFIX = "..."

export type RouteSegment =
  | { readonly kind: "literal"; readonly text: string }
  | { readonly kind: "parameter" }
  | { readonly kind: "rest" }

export function routeSegment(segment: string): RouteSegment | null {
  const parameter = PARAMETER.exec(segment)
  if (parameter !== null) {
    return parameter[1]?.endsWith(REST_SUFFIX) === true ? { kind: "rest" } : { kind: "parameter" }
  }
  return /[{}*?#]/.test(segment) || isDotSegment(segment)
    ? null
    : { kind: "literal", text: segment }
}

/** A route's HTTP path as the router matches it: a parameter's name is the handler's own. */
export function routePattern(path: string): string {
  return path.split("/").map(withoutParameterName).join("/")
}

function withoutParameterName(segment: string): string {
  const read = segment.startsWith("{") ? routeSegment(segment) : null
  if (read === null || read.kind === "literal") return segment
  return read.kind === "rest" ? `{${REST_SUFFIX}}` : "{}"
}

// A URL's `.` and `..` are resolved before any router reads the path, so neither is a segment.
function isDotSegment(segment: string): boolean {
  return segment === "." || segment === ".."
}

/** A route's HTTP path in its one spelling, or `null` where it is outside the route grammar. */
export function canonicalRoutePath(path: string): string | null {
  const parsed = splitHttpPath(path)
  return parsed === null || !isRouteGrammar(parsed) ? null : formatHttpPath(parsed)
}

function isRouteGrammar({ segments }: HttpPath): boolean {
  return segments.every((segment, index) => {
    const read = routeSegment(segment)
    return read !== null && (read.kind !== "rest" || index === segments.length - 1)
  })
}

export function splitHttpPath(path: string): HttpPath | null {
  const unknownPrefix = path.startsWith(`${ANY}/`)
  if (!unknownPrefix && !path.startsWith("/")) return null
  const rest = unknownPrefix ? path.slice(ANY.length) : path
  return { unknownPrefix, segments: rest.split("/").filter((segment) => segment.length > 0) }
}

export function formatHttpPath({ unknownPrefix, segments }: HttpPath): string {
  return `${unknownPrefix ? ANY : ""}/${segments.join("/")}`
}

/** The prefix of a scope served under a prefix no file says. */
export const UNKNOWN_HTTP_PREFIX: string = `${ANY}/`

/**
 * `path` served under `prefix`. A path led by a prefix its file does not say is served wherever
 * that prefix is, so a mount adds nothing it can place; and past a prefix ending in `{name...}`,
 * which matches any number of segments, where the path begins is unsaid too.
 */
export function joinHttpPaths(prefix: string, path: string): string | null {
  const outer = splitHttpPath(prefix === "" ? "/" : prefix)
  const inner = splitHttpPath(path)
  if (outer === null || inner === null) return null
  if (inner.unknownPrefix) return canonicalRoutePath(path)
  const last = outer.segments.at(-1)
  const outerEndsInRest = last !== undefined && routeSegment(last)?.kind === "rest"
  if (outerEndsInRest && inner.segments.length > 0) {
    return canonicalRoutePath(formatHttpPath({ unknownPrefix: true, segments: inner.segments }))
  }
  return canonicalRoutePath(
    formatHttpPath({
      unknownPrefix: outer.unknownPrefix,
      segments: [...outer.segments, ...inner.segments],
    }),
  )
}

const TRPC_SEPARATOR = "."

/** A tRPC procedure path's keys; `null` where one is empty or one a name could not spell. */
export function trpcPathKeys(path: string): string[] | null {
  if (path === "") return []
  const keys = path.split(TRPC_SEPARATOR)
  return keys.every((key) => key.length > 0 && key !== COMPUTED_TARGET_SEGMENT) ? keys : null
}

export function joinTrpcPaths(prefix: string, path: string): string {
  if (prefix === "") return path
  return path === "" ? prefix : `${prefix}${TRPC_SEPARATOR}${path}`
}

const URL_SCHEME = /^(?:\*|[A-Za-z][A-Za-z0-9+.-]*):\/\//
const LOCAL_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "[::1]",
  "[::]",
])
const NAMES_SOMETHING = /[\p{L}\p{N}]/u

/**
 * The path a request's URL asks for, its `.` and `..` resolved as a URL's are, or `null` where it
 * asks for none the scan could serve: a relative URL, one to a host the source names, one that names
 * nothing past its substitutions, or one holding a brace, which no route's literal holds.
 */
export function requestPathOf(url: string): string | null {
  const cut = url.search(/[?#]/)
  const written = cut < 0 ? url : url.slice(0, cut)
  const path = pathPastHost(written)
  if (path === null) return null
  const parsed = splitHttpPath(path)
  if (parsed === null || parsed.segments.some((segment) => /[{}]/.test(segment))) return null
  const segments = withoutDotSegments(parsed.segments)
  const named = segments.some((segment) => NAMES_SOMETHING.test(segment))
  return named ? formatHttpPath({ unknownPrefix: parsed.unknownPrefix, segments }) : null
}

function withoutDotSegments(segments: readonly string[]): string[] {
  const resolved: string[] = []
  for (const segment of segments) {
    if (segment === "..") resolved.pop()
    else if (segment !== ".") resolved.push(segment)
  }
  return resolved
}

function pathPastHost(url: string): string | null {
  const scheme = URL_SCHEME.exec(url)
  const authority = scheme !== null ? scheme[0].length : url.startsWith("//") ? 2 : null
  if (authority === null) return url
  const slash = url.indexOf("/", authority)
  const host = url.slice(authority, slash < 0 ? url.length : slash)
  if (!isPlaceableHost(host)) return null
  return slash < 0 ? "/" : url.slice(slash)
}

// A host the source leaves wholly to a substitution may be a service in the workspace, and so may
// this machine; any other is outside it, one that names its domain around a substitution included.
function isPlaceableHost(authority: string): boolean {
  const host = authority.slice(authority.lastIndexOf("@") + 1)
  const port = host.startsWith("[") ? host.indexOf("]:") + 1 : host.lastIndexOf(":")
  const name = port > 0 ? host.slice(0, port) : host
  return name === ANY || LOCAL_HOSTS.has(name.toLowerCase())
}
