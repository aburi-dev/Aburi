import { routePathsOfPattern, routePattern } from "@aburi/core"
import type { Symbol as IRSymbol, Route } from "@aburi/types"
import { entriesOf, type Heading, type MiddlewareEntry } from "./entries"
import { readUsePath, runsFor, type UsePath } from "./use-path"

/** Middleware its Symbol names ahead of routes of its own. */
export interface OwnGuard {
  readonly entry: MiddlewareEntry
  readonly name: string
  readonly routes: readonly Route[]
  /** How many of `routes` it runs ahead of, where the entries do not say which. */
  readonly held: number
}

/** The middleware a Symbol names, and which of its own routes each runs ahead of. */
export interface OwnMiddleware {
  readonly entries: readonly MiddlewareEntry[]
  readonly guards: readonly OwnGuard[]
  /** The Symbol's routes that an entry is ahead of. */
  coveredBy(entry: MiddlewareEntry): readonly Route[]
  /** How many of the Symbol's `routes` it runs `name` ahead of. */
  countHolding(name: string, routes: readonly Route[]): number
  /** What heads the entries of a route; null where nothing in the Symbol tells its routes apart. */
  keyOf(route: Route): string | null
  /** The routes registered as `key`. */
  routesAt(key: string): readonly Route[]
}

type RouteHeading = Extract<Heading, { kind: "route" | "method" | "procedure" }>

export function ownMiddleware(symbol: IRSymbol): OwnMiddleware {
  const entries = entriesOf(symbol)
  const routes = symbol.routes ?? []
  const placed = placedRoutes(entries, routes)
  const routesAt = (key: string) => placed.get(key) ?? []
  const indexed = new Map(entries.map((entry, index) => [entry, index]))
  const exact = isExactUse(symbol)

  // A chain runs in the order it is written, so what a `use` is ahead of is registered after it.
  const registeredAfter = (entry: MiddlewareEntry): MiddlewareEntry[] =>
    entries.slice((indexed.get(entry) ?? 0) + 1).filter(({ heading }) => isRouteHeading(heading))
  const routesOfEntries = (some: readonly MiddlewareEntry[]) => [
    ...new Set(some.flatMap(({ key }) => (key === null ? [] : routesAt(key)))),
  ]

  function coveredBy(entry: MiddlewareEntry): readonly Route[] {
    const { heading, key } = entry
    if (heading === null || key === null) {
      return placed.size === 0 ? routes : routesOfEntries(registeredAfter(entry))
    }
    if (heading.kind === "use") {
      const path = heading.path === null ? null : readUsePath(heading.path, { exact })
      return routesOfEntries(registeredAfter(entry).filter((later) => isUnder(path, later.heading)))
    }
    // Fastify runs a hook for the routes registered ahead of the plugin that adds it as well.
    if (heading.kind === "register") return routes
    const own = routesAt(key)
    if (heading.kind !== "route" && heading.kind !== "method") return own
    if (heading.method !== "*") return own
    // An `all` ahead of other methods in one chain runs first for each of them.
    const paths = new Set(own.map(({ path }) => routePattern(path)))
    const later = routesOfEntries(registeredAfter(entry)).filter(
      ({ path }) =>
        paths.has(routePattern(path)) || (heading.kind === "method" && own.length === 0),
    )
    return [...new Set([...own, ...later])]
  }

  /** Whether an entry by method alone leaves open which of several routes it is ahead of. */
  function isAmbiguous({ heading, key }: MiddlewareEntry): boolean {
    if (heading?.kind !== "method" || heading.method === "*" || key === null) return false
    return routesAt(key).length > 1 && entries.filter((other) => other.key === key).length > 1
  }

  function countHolding(name: string, asked: readonly Route[]): number {
    const naming = entries.filter((entry) => entry.name === name)
    const sure = new Set(naming.filter((entry) => !isAmbiguous(entry)).flatMap(coveredBy))
    const open = asked.filter((route) => !sure.has(route))
    const unsure = new Set(naming.filter(isAmbiguous).flatMap(({ key }) => key ?? []))
    return [...unsure].reduce((count, key) => {
      const holders = naming.filter((entry) => entry.key === key).length
      const those = routesAt(key).filter((route) => open.includes(route))
      return count + Math.min(holders, those.length)
    }, asked.length - open.length)
  }

  function guards(): OwnGuard[] {
    const read = new Map<string, OwnGuard>()
    for (const entry of entries) {
      const { name, key } = entry
      if (name === null) continue
      const covered = coveredBy(entry)
      const ambiguous = isAmbiguous(entry)
      const id = JSON.stringify([key, name])
      const known = read.get(id)
      const held = ambiguous ? (known?.held ?? 0) + 1 : covered.length
      read.set(id, { entry: known?.entry ?? entry, name, routes: covered, held })
    }
    return [...read.values()]
  }

  return {
    entries,
    guards: guards(),
    coveredBy,
    countHolding,
    keyOf: (route) => [...placed].find(([, those]) => those.includes(route))?.[0] ?? null,
    routesAt,
  }
}

/** Whether the framework runs a `use` at the path it is written with and not under it. */
export function isExactUse({ extKind }: IRSymbol): boolean {
  return extKind?.startsWith("framework:hono:") === true
}

function isRouteHeading(heading: Heading | null): heading is RouteHeading {
  return heading?.kind === "route" || heading?.kind === "method" || heading?.kind === "procedure"
}

function isUnder(path: UsePath | null, heading: Heading | null): boolean {
  if (path === null || heading?.kind !== "route" || heading.path === null) return false
  return writtenPaths(heading.path).some((written) => runsFor(path, written, { mounted: false }))
}

/** The paths a route written `/files/*` or `/users/:id?` is served at, a parameter's name left out. */
function writtenPaths(written: string): readonly string[] {
  return (routePathsOfPattern([written]) ?? [written]).map(routePattern)
}

/** Each heading among `entries`, with those of `routes` registered under it. */
export function placedRoutes(
  entries: readonly MiddlewareEntry[],
  routes: readonly Route[],
): ReadonlyMap<string, readonly Route[]> {
  const headings = new Map<string, RouteHeading>()
  for (const { heading, key } of entries) {
    if (key !== null && isRouteHeading(heading)) headings.set(key, heading)
  }
  const written: WrittenRoute[] = []
  const placed = new Map<string, readonly Route[]>()
  const procedures = [...headings].flatMap(([key, { kind }]) => (kind === "procedure" ? [key] : []))
  for (const [key, heading] of headings) {
    switch (heading.kind) {
      case "method":
        placed.set(
          key,
          routes.filter(({ method }) => method === heading.method),
        )
        break
      case "procedure":
        placed.set(
          key,
          routes.filter(({ path }) => longestEnding(path, procedures, ".") === key),
        )
        break
      case "route":
        placed.set(key, [])
        if (heading.path !== null) {
          written.push({ key, method: heading.method, paths: writtenPaths(heading.path) })
        }
        break
      default:
        heading satisfies never
    }
  }
  for (const [key, those] of routesAsWritten(written, routes)) placed.set(key, those)
  return placed
}

interface WrittenRoute {
  readonly key: string
  readonly method: string
  readonly paths: readonly string[]
}

/**
 * The routes each registration makes: those of its path under every prefix the Symbol is mounted
 * at. A mount serves all the registrations, so what precedes one path is a prefix only where every
 * other is served behind it, which tells `/` from a mounted `/:id`.
 */
function routesAsWritten(
  written: readonly WrittenRoute[],
  routes: readonly Route[],
): Map<string, Route[]> {
  const served = new Map(
    routes.map((route) => [`${route.method} ${routePattern(route.path)}`, route]),
  )
  const under = (prefix: string, { method, paths }: WrittenRoute) =>
    paths.map((path) => served.get(`${method} ${mountedAt(prefix, path)}`))
  const [first] = written
  const prefixes = new Set(
    first === undefined
      ? []
      : routes.flatMap(({ method, path }) =>
          method === first.method ? (prefixBefore(routePattern(path), first.paths[0]) ?? []) : [],
        ),
  )
  const mounts = [...prefixes].filter((prefix) =>
    written.every((registered) => !under(prefix, registered).includes(undefined)),
  )
  if (mounts.length > 0) {
    return new Map(
      written.map((registered) => [
        registered.key,
        mounts.flatMap((prefix) =>
          under(prefix, registered).flatMap((route) => (route === undefined ? [] : [route])),
        ),
      ]),
    )
  }
  const paths = written.flatMap((registered) => registered.paths)
  return new Map(
    written.map((registered) => [
      registered.key,
      routes.filter(
        ({ method, path }) =>
          method === registered.method &&
          registered.paths.includes(longestEnding(routePattern(path), paths, "") ?? ROOT),
      ),
    ]),
  )
}

const ROOT = "/"

function mountedAt(prefix: string, path: string): string {
  if (path !== ROOT) return `${prefix}${path}`
  return prefix === "" || prefix === "*" ? `${prefix}${ROOT}` : prefix
}

function prefixBefore(served: string, path: string | undefined): string | null {
  if (path === undefined) return null
  if (path === ROOT) return served.endsWith(ROOT) ? served.slice(0, -1) : served
  return served.endsWith(path) ? served.slice(0, -path.length) : null
}

function longestEnding(
  path: string,
  endings: readonly string[],
  separator: string,
): string | undefined {
  return endings
    .filter((ending) => path === ending || path.endsWith(`${separator}${ending}`))
    .toSorted((one, other) => other.length - one.length)[0]
}
