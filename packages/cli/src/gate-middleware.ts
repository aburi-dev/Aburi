import { routePattern } from "@aburi/core"
import {
  type IR,
  type Symbol as IRSymbol,
  logicChangedOnlyByRenames,
  type Route,
  type SymbolChange,
} from "@aburi/types"

/** Said of a registration that wrote its middleware in place, which has no name. */
const UNNAMED = "no longer registered"

/** The extKinds of a Symbol that puts middleware ahead of other Symbols' routes. */
const MIDDLEWARE_EXT_KIND = /^framework:[^:]+:(?:client-)?middleware$/
const REGISTRATION_EXT_KINDS: ReadonlySet<string> = new Set([
  // Express mounts a router and an imported middleware alike: `app.use("/admin", requireAdmin)`.
  "framework:express:mount",
  "framework:sveltekit:handle",
])
const FASTIFY_HOOK = "framework:fastify:hook"
const FASTIFY_HOOKS_AHEAD: ReadonlySet<string> = new Set([
  "hook:onRequest",
  "hook:preParsing",
  "hook:preValidation",
  "hook:preHandler",
])

/**
 * What each change takes from ahead of a route: the middleware entries a pair's head no longer
 * holds, those of a removed route another Symbol serves without them, and a registration gone from
 * the app. A route that is itself gone lost none.
 */
export function middlewareLossesOf(
  changes: readonly SymbolChange[],
  head: Pick<IR, "symbols">,
): (change: SymbolChange) => readonly string[] {
  const added = changes.flatMap((change) => (change.status === "added" ? [change.symbol] : []))
  return (change) => {
    if (change.status === "removed") {
      if ((change.duplicateOf ?? null) !== null) return []
      return putsAhead(change.symbol)
        ? lostRegistration(change.symbol, added)
        : lostByEndpoint(change.symbol, head.symbols)
    }
    if (!("before" in change) || change.before.dropped || change.after.dropped) return []
    if ("delta" in change && logicChangedOnlyByRenames(change.delta)) return []
    return lostEntries(change.before, change.after)
  }
}

function putsAhead({ extKind, derivedBy }: IRSymbol): boolean {
  if (extKind === null) return false
  if (extKind === FASTIFY_HOOK) return derivedBy.some((entry) => FASTIFY_HOOKS_AHEAD.has(entry))
  return REGISTRATION_EXT_KINDS.has(extKind) || MIDDLEWARE_EXT_KIND.test(extKind)
}

function lostRegistration(removed: IRSymbol, added: readonly IRSymbol[]): readonly string[] {
  const names = removed.middleware ?? []
  const moved = added.some(
    (symbol) =>
      symbol.extKind === removed.extKind &&
      (names.length === 0
        ? symbol.name === removed.name
        : JSON.stringify(symbol.middleware) === JSON.stringify(names)),
  )
  if (moved) return []
  return names.length === 0 ? [UNNAMED] : names
}

function lostByEndpoint(removed: IRSymbol, head: readonly IRSymbol[]): readonly string[] {
  const names = entriesOf(removed).flatMap(({ name }) => (name === null ? [] : [name]))
  const endpoints = new Set((removed.routes ?? []).map(endpointKey))
  if (names.length === 0 || endpoints.size === 0) return []
  const servers = head.filter((symbol) =>
    (symbol.routes ?? []).some((route) => endpoints.has(endpointKey(route))),
  )
  if (servers.length === 0) return []
  const kept = new Set(servers.flatMap(entriesOf).map(({ name }) => name))
  return names.filter((name) => !kept.has(name))
}

function endpointKey({ protocol, method, path }: Route): string {
  return JSON.stringify([protocol, method, routePattern(path)])
}

interface MiddlewareEntry {
  readonly written: string
  /** The route of the Symbol the name runs ahead of, where the Symbol registers several. */
  readonly route: string | null
  /** Null for the mark of a route that takes none. */
  readonly name: string | null
}

const QUOTED_ROUTE = /^("(?:[^"\\]|\\.)*")(?: (.+))?$/s
const PREFIXED_ROUTE = /^([^\s"'(),:]+):(.*)$/s

function entriesOf(symbol: IRSymbol): MiddlewareEntry[] {
  return (symbol.middleware ?? []).map((written) => {
    const [, route, name] = QUOTED_ROUTE.exec(written) ?? PREFIXED_ROUTE.exec(written) ?? []
    if (route === undefined) return { written, route: null, name: written }
    return { written, route: withoutParameterNames(route), name: name || null }
  })
}

/** `:id` and `:userId` are one parameter, in the paths a registration writes. */
function withoutParameterNames(route: string): string {
  return route.replace(/\/:\w+/g, "/:")
}

function lostEntries(before: IRSymbol, after: IRSymbol): readonly string[] {
  const now = entriesOf(after)
  const held = new Map<string | null, string[] | null>()
  return entriesOf(before).flatMap(({ written, route, name }) => {
    if (name === null) return []
    let names = held.get(route)
    if (names === undefined) {
      names = namesAheadOf(route, now, after)
      held.set(route, names)
    }
    if (names === null) return []
    const at = names.indexOf(name)
    if (at === -1) return [written]
    names.splice(at, 1)
    return []
  })
}

/** What the head runs ahead of a base entry's route, or null where the route itself is gone. */
function namesAheadOf(
  route: string | null,
  now: readonly MiddlewareEntry[],
  head: IRSymbol,
): string[] | null {
  const namesIn = (entries: readonly MiddlewareEntry[]) =>
    entries.flatMap(({ name }) => (name === null ? [] : [name]))
  const own = now.filter((entry) => entry.route === route)
  if (own.length > 0) return namesIn(own)
  // A Symbol that registers one route names it on no entry, so one that came to register several,
  // or was left with one, holds the names of the same route under another heading.
  if (route === null) return namesIn(now)
  const namesNoRoute = now.every((entry) => entry.route === null)
  if (isUse(route)) return namesNoRoute ? namesIn(now) : []
  // A tRPC router marks no procedure that takes none, and each other registration marks its own.
  if (isTrpc(head)) return serves(head, route) ? [] : null
  return namesNoRoute && serves(head, route) ? namesIn(now) : null
}

function isUse(route: string): boolean {
  return route.startsWith('"use ')
}

function isTrpc({ extKind }: IRSymbol): boolean {
  return extKind?.startsWith("framework:trpc:") === true
}

/** Whether the Symbol serves the route an entry is headed by, or its scan could not say. */
function serves(symbol: IRSymbol, route: string): boolean {
  if (symbol.routes === undefined || symbol.unplacedRoutes === true) return true
  if (isTrpc(symbol)) {
    return symbol.routes.some(({ path }) => path === route || path.endsWith(`.${route}`))
  }
  const [method = "", path = ""] = route.replaceAll('"', "").split(" ")
  const served = method === "all" ? "*" : method.toUpperCase()
  const pattern = path.replace(/\/:(?=\/|$)/g, "/{}")
  return symbol.routes.some(
    (known) => known.method === served && routePattern(known.path).endsWith(pattern),
  )
}
