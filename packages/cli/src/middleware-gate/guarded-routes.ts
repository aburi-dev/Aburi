import type { Symbol as IRSymbol, Route } from "@aburi/types"
import { readMounts } from "./mounts"
import { type OwnGuard, type OwnMiddleware, ownMiddleware, placedRoutes } from "./own-middleware"
import { type Guard, type Registration, registrationsOf } from "./registrations"
import { EVERYWHERE, runsFor } from "./use-path"

/** What runs ahead of the routes of one document. */
export interface GuardedRoutes {
  readonly symbols: readonly IRSymbol[]
  own(symbol: IRSymbol): OwnMiddleware
  registrationsOf(symbol: IRSymbol): readonly Registration[]
  /** The middleware `symbol` names that it registers ahead of no other Symbol's routes. */
  guardsOf(symbol: IRSymbol): readonly OwnGuard[]
  /** The registrations of one middleware, wherever they are. */
  registering(guard: Guard): readonly Registration[]
  /** Whether a registration runs for the whole app rather than for the routes of one router. */
  isAppWide(registration: Registration): boolean
  /** The routes a registration runs ahead of, by the Symbol that serves them. */
  coveredBy(registration: Registration): readonly ServedRoutes[]
  /** How many of the `routes` of `symbol` the middleware runs ahead of. */
  countHolding(guard: Guard, symbol: IRSymbol, routes: readonly Route[]): number
}

export interface ServedRoutes {
  readonly symbol: IRSymbol
  readonly routes: readonly Route[]
}

/**
 * How far a registration is taken to run where the mounts do not say. One of the base's that leads
 * to no route the scan read `may run` for any of its framework and Component, so that its loss is
 * told. One of the head's runs only where it `is mounted`, unless the change made it: that one may
 * `take over` from what the change removed, for a router no mount leads to as well.
 */
export type Reach = "may run" | "is mounted" | "take over"

const ANY_METHOD = "*"
/** The frameworks whose apps include a router by a value, which no Symbol of theirs names. */
const INCLUDES_UNNAMED = /^framework:(?:django|fastapi|flask):/

export function guardedRoutes(
  symbols: readonly IRSymbol[],
  reachOf: (registration: Registration) => Reach,
): GuardedRoutes {
  const mounts = readMounts(symbols)
  const owns = new Map<IRSymbol, OwnMiddleware>()
  const own = (symbol: IRSymbol) => remembered(owns, symbol, () => ownMiddleware(symbol))
  const registrations = new Map<IRSymbol, readonly Registration[]>()
  for (const symbol of symbols) {
    if (symbol.extKind === null) continue
    const read = registrationsOf(symbol, own(symbol), mounts)
    if (read.length > 0) registrations.set(symbol, read)
  }
  const byIdentity = new Map<string, Registration[]>()
  for (const registration of [...registrations.values()].flat()) {
    remembered(byIdentity, registration.identity, () => []).push(registration)
  }
  const registering = ({ identity }: Guard) => byIdentity.get(identity) ?? []
  const isAppWide = ({ host }: Registration) => mounts.isApp(host)

  const placed = new Map<IRSymbol, ReadonlyMap<string, readonly Route[]>>()
  /** What `symbol` registers by reference: each heading, with the routes of the functions there. */
  const byReference = (symbol: IRSymbol) =>
    remembered(placed, symbol, () =>
      placedRoutes(
        own(symbol).entries,
        mounts.handlersOf(symbol).flatMap(({ routes = [] }) => routes),
      ),
    )

  /** Whether `symbol` is served behind the registration, as its mounts say or leave open. */
  function serves(registration: Registration, symbol: IRSymbol): boolean {
    const mounted = mounts.servedThrough(registration.host)
    if (mounted.has(symbol)) return true
    const reach = reachOf(registration)
    return (
      reach !== "is mounted" &&
      isAppWide(registration) &&
      symbol.component === registration.symbol.component &&
      [null, frameworkOf(registration.symbol)].includes(frameworkOf(symbol)) &&
      (mounted.size === 0 ||
        INCLUDES_UNNAMED.test(registration.symbol.extKind ?? "") ||
        (reach === "take over" && mounts.isStray(mounts.hostOf(symbol))))
    )
  }

  function routesBehind(
    registration: Registration,
    symbol: IRSymbol,
    routes: readonly Route[],
  ): readonly Route[] {
    const entry = own(symbol).entries.find(({ written }) => written === registration.said)
    if (symbol === registration.symbol && entry !== undefined) {
      const covered = own(symbol).coveredBy(entry)
      return routes.filter((route) => covered.includes(route))
    }
    const { endpoint, host } = registration
    if (endpoint !== null) {
      const registered = byReference(registration.symbol).get(endpoint.key) ?? []
      if (registered.length > 0) return routes.filter((route) => registered.includes(route))
    }
    const path = registration.path ?? (reachOf(registration) === "may run" ? EVERYWHERE : null)
    if (path === null || !serves(registration, symbol)) return []
    const mounted = endpoint !== null || mounts.isMounted(host)
    return routes.filter(
      (route) =>
        (endpoint === null || [ANY_METHOD, route.method].includes(endpoint.method)) &&
        runsFor(path, route.path, { mounted }),
    )
  }

  const servers = symbols.filter(({ routes = [] }) => routes.length > 0)
  return {
    symbols,
    own,
    registrationsOf: (symbol) => registrations.get(symbol) ?? [],
    guardsOf(symbol) {
      const registered = new Set((registrations.get(symbol) ?? []).map(({ said }) => said))
      return own(symbol).guards.filter(
        ({ entry, name }) =>
          entry.heading?.kind !== "register" &&
          !registered.has(entry.written) &&
          mounts.routerNamed(symbol, name) === null,
      )
    },
    registering,
    isAppWide,
    coveredBy: (registration) =>
      servers.flatMap((symbol) => {
        const routes = routesBehind(registration, symbol, symbol.routes ?? [])
        return routes.length === 0 ? [] : [{ symbol, routes }]
      }),
    countHolding(guard, symbol, routes) {
      const behind = new Set(
        registering(guard).flatMap((registration) => routesBehind(registration, symbol, routes)),
      )
      const others = routes.filter((route) => !behind.has(route))
      const named = guard.name === null ? 0 : own(symbol).countHolding(guard.name, others)
      return behind.size + named
    },
  }
}

export function frameworkOf({ extKind }: IRSymbol): string | null {
  return /^framework:[^:]+/.exec(extKind ?? "")?.[0] ?? null
}

function remembered<K, V>(known: Map<K, V>, key: K, read: () => V): V {
  let value = known.get(key)
  if (value === undefined) {
    value = read()
    known.set(key, value)
  }
  return value
}
