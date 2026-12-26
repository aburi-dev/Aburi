import { routePattern, UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import type { IR, Symbol as IRSymbol, Route, SymbolChange, SymbolId } from "@aburi/types"
import { appendTo } from "./collections"
import { type RouteShift, routeShift, sameEndpoint } from "./routes"

const ANY_METHOD = "*"

/** The two documents a diff compared, and its entries, which say how their Symbols pair. */
export interface ComparedRoutes {
  readonly base: Pick<IR, "symbols">
  readonly head: Pick<IR, "symbols">
  readonly changes: readonly SymbolChange[]
}

/** An endpoint the base served and the head does not. */
export interface RemovedRoute {
  readonly route: Route
  /** The base Symbols that served it, in the document's order. */
  readonly symbols: readonly IRSymbol[]
}

/** A pair whose Symbol stopped serving one endpoint and serves another. */
export interface ChangedRoutes extends RouteShift {
  readonly before: IRSymbol
  readonly after: IRSymbol
}

/**
 * The endpoints no Symbol of the head serves any more, whichever served them, so a handler that
 * moved takes its routes along and a router mounted under another path loses them. What test code
 * alone serves in the head keeps no endpoint of the code under test.
 */
export function removedRoutes({ base, head, changes }: ComparedRoutes): RemovedRoute[] {
  const lostFiles = symbolsOfLostFiles(changes)
  const headOf = headsByBaseId({ base, head, changes })
  const application = (symbol: IRSymbol) => symbol.inTestFile !== true
  const served = {
    application: servingOf(base.symbols.filter(application), head.symbols.filter(application)),
    anywhere: servingOf(base.symbols, head.symbols),
  }
  const removed = new Map<string, { route: Route; symbols: IRSymbol[] }>()
  for (const symbol of base.symbols) {
    if (symbol.routes === undefined || lostFiles.has(symbol.id)) continue
    const after = headOf.get(symbol.id)
    if (after?.unplacedRoutes === true) continue
    const isServed = application(symbol) ? served.application : served.anywhere
    for (const route of symbol.routes) {
      if (isServed(route, after)) continue
      const key = isUnplaced(route) ? `${endpointKey(route)} ${symbol.id}` : endpointKey(route)
      const known = removed.get(key)
      if (known === undefined) removed.set(key, { route, symbols: [symbol] })
      else known.symbols.push(symbol)
    }
  }
  return [...removed.values()]
}

/**
 * The pairs whose Symbol moved to another endpoint, those the diff has no entry for included: a
 * mount's new path changes nothing of the handlers under it. One that only gained an endpoint, or
 * only lost one, moved nowhere.
 */
export function changedRoutes(compared: ComparedRoutes): ChangedRoutes[] {
  const headOf = headsByBaseId(compared)
  return compared.base.symbols.flatMap((before) => {
    const after = headOf.get(before.id)
    if (after === undefined) return []
    const shift = routeShift(before, after)
    if (shift.lost.length === 0 || shift.gained.length === 0) return []
    return [{ before, after, ...shift }]
  })
}

/** The base Symbols whose fate the diff cannot say, the head's scan having skipped their file. */
function symbolsOfLostFiles(changes: readonly SymbolChange[]): ReadonlySet<SymbolId> {
  return new Set(
    changes.flatMap((change) =>
      change.status === "unknown" && change.absentFrom === "head" ? [change.symbol.id] : [],
    ),
  )
}

/** What each base Symbol is in the head; the diff has no entry for one it found unchanged. */
function headsByBaseId({ head, changes }: ComparedRoutes): ReadonlyMap<SymbolId, IRSymbol> {
  const heads = new Map(head.symbols.map((symbol) => [symbol.id, symbol]))
  const pairs = changes.flatMap((change) => ("before" in change ? [change] : []))
  for (const change of changes) if (change.status === "added") heads.delete(change.symbol.id)
  for (const { after } of pairs) heads.delete(after.id)
  for (const { before, after } of pairs) heads.set(before.id, after)
  return heads
}

/** Whether `head` still serves an endpoint a base Symbol did, `after` being that Symbol's pair. */
type IsServed = (route: Route, after: IRSymbol | undefined) => boolean

function servingOf(base: readonly IRSymbol[], head: readonly IRSymbol[]): IsServed {
  const were = serversByEndpoint(base)
  const are = serversByEndpoint(head)
  const servers = (route: Route) => are.get(endpointKey(route)) ?? 0
  // An endpoint both sides list is itself, so only one the head lists anew can be the one the base
  // wrote with a prefix its scan could not read, or without.
  const anew = new Map<string, Route[]>()
  for (const { routes = [] } of head) {
    for (const route of routes) {
      if (!were.has(endpointKey(route))) appendTo(anew, route.protocol, route)
    }
  }
  const isListedAnew = (route: Route) =>
    (anew.get(route.protocol) ?? []).some((other) => sameEndpoint(route, other))
  return (route, after) => {
    const underAnyMethod = { ...route, method: ANY_METHOD }
    if (isListedAnew(route) || isListedAnew(underAnyMethod)) return true
    if (!isUnplaced(route)) return servers(route) > 0 || servers(underAnyMethod) > 0
    // Two routers mounted out of sight write one path and serve two endpoints, so one of them
    // being there says nothing of the other.
    return (
      servers(route) >= (were.get(endpointKey(route)) ?? 0) ||
      (after?.routes ?? []).some((other) => sameEndpoint(route, other))
    )
  }
}

function serversByEndpoint(symbols: readonly IRSymbol[]): ReadonlyMap<string, number> {
  const servers = new Map<string, number>()
  for (const { routes = [] } of symbols) {
    for (const route of routes) {
      const key = endpointKey(route)
      servers.set(key, (servers.get(key) ?? 0) + 1)
    }
  }
  return servers
}

function isUnplaced({ protocol, path }: Route): boolean {
  return protocol === "http" && path.startsWith(UNKNOWN_HTTP_PREFIX)
}

function endpointKey({ protocol, method, path }: Route): string {
  return JSON.stringify([protocol, method, protocol === "http" ? routePattern(path) : path])
}
