import {
  type IR,
  type Symbol as IRSymbol,
  isTestCode,
  type Route,
  type SymbolChange,
  type SymbolId,
} from "@aburi/types"
import { type EndpointServer, endpointKey, endpointServers, isUnplaced } from "./endpoint-servers"
import { type RouteShift, routeShift } from "./routes"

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
  const application = (symbol: IRSymbol) => !isTestCode(symbol)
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
export function headsByBaseId({ head, changes }: ComparedRoutes): ReadonlyMap<SymbolId, IRSymbol> {
  const heads = new Map(head.symbols.map((symbol) => [symbol.id, symbol]))
  const pairs = changes.flatMap((change) => ("before" in change ? [change] : []))
  for (const change of changes) if (change.status === "added") heads.delete(change.symbol.id)
  for (const { after } of pairs) heads.delete(after.id)
  for (const { before, after } of pairs) heads.set(before.id, after)
  return heads
}

/** Whether the head still serves an endpoint a base Symbol did, `after` being that Symbol's pair. */
type IsServed = (route: Route, after: IRSymbol | undefined) => boolean

function servingOf(base: readonly IRSymbol[], head: readonly IRSymbol[]): IsServed {
  const servers = endpointServers(base, head)
  const were = endpointServers(base, base)
  const accountedFor = new Map<Route, string>()
  return (route, after) => {
    if (after !== undefined && servers.within(after, route).length > 0) return true
    const now = servers.of(route)
    const itself = now.filter(({ byEnding }) => !byEnding)
    // Two routers mounted out of sight write one path and serve two endpoints, so one of them
    // being there says nothing of the other.
    if (itself.length >= (isUnplaced(route) ? were.of(route).length : 1)) return true
    return isAccountedFor(route, now, accountedFor)
  }
}

/**
 * Whether a route the head lists anew is taken for the endpoint, by its ending alone. One is taken
 * for one path at most, or a single new router would account for all that was removed.
 */
function isAccountedFor(
  route: Route,
  now: readonly EndpointServer[],
  accountedFor: Map<Route, string>,
): boolean {
  const path = endpointKey({ ...route, method: "" })
  const taken = now.find(
    ({ byEnding, route: anew }) => byEnding && (accountedFor.get(anew) ?? path) === path,
  )
  if (taken === undefined) return false
  accountedFor.set(taken.route, path)
  return true
}
