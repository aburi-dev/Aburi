import type {
  Dependency,
  Effect,
  EndpointProtocol,
  EndpointRequest,
  IR,
  Symbol as IRSymbol,
  Route,
  RouteDeclaration,
  SymbolId,
} from "@aburi/types"
import { symbolIdParts, trySymbolId } from "../id"
import { compareCodeUnit } from "../order"
import { httpMatchScore, type ReadRoute, readRoutePath } from "./endpoint-match"
import { ANY, joinHttpPaths, joinTrpcPaths, splitHttpPath } from "./endpoint-path"

export interface MatchEndpointsInput {
  /** Sorted by id, their calls resolved and their effects propagated. */
  readonly symbols: readonly IRSymbol[]
  /** What each Symbol's framework plugin declares, spelled as the Document spells it. */
  readonly routeDeclarations: ReadonlyMap<SymbolId, readonly RouteDeclaration[]>
  /** `false` composes and writes the routes and matches no request to them. */
  readonly match: boolean
}

export interface MatchEndpointsResult {
  /** The input's Symbols, each kept one with the routes it serves and the servers of its requests. */
  readonly symbols: IRSymbol[]
  /** One `via: "http"` Dependency for each sender and server, sorted. */
  readonly dependencies: Dependency[]
}

export function matchEndpoints(input: MatchEndpointsInput): MatchEndpointsResult {
  const byId = new Map<SymbolId, IRSymbol>(input.symbols.map((symbol) => [symbol.id, symbol]))
  const served = composeRoutes(input.symbols, input.routeDeclarations, byId)
  const endpoints = input.match ? indexEndpoints(served) : null
  const symbols = input.symbols.map((symbol) => {
    if (symbol.dropped) return symbol
    const routes = served.get(symbol.id)
    const effects = endpoints === null ? symbol.effects : withServers(symbol, endpoints)
    if (routes === undefined && effects === symbol.effects) return symbol
    return { ...symbol, effects, ...(routes === undefined ? {} : { routes }) }
  })
  return { symbols, dependencies: requestDependencies(symbols) }
}

interface Mount {
  readonly from: SymbolId
  readonly path: string
}

interface Endpoint {
  readonly server: SymbolId
  readonly scope: SymbolId
  readonly route: RouteDeclaration
}

/** Each kept Symbol's routes, every prefix the scopes it is served in are mounted under applied. */
function composeRoutes(
  symbols: readonly IRSymbol[],
  declarations: ReadonlyMap<SymbolId, readonly RouteDeclaration[]>,
  byId: ReadonlyMap<SymbolId, IRSymbol>,
): Map<SymbolId, Route[]> {
  const mounts = new Map<string, Mount[]>()
  const endpoints: Endpoint[] = []
  for (const symbol of symbols) {
    for (const route of declarations.get(symbol.id) ?? []) {
      const scope = scopeOf(symbol.id, route.on, byId)
      if (route.mount === undefined) {
        if (!symbol.dropped) endpoints.push({ server: symbol.id, scope, route })
        continue
      }
      for (const reached of mountedSymbols(symbol, route.mount)) {
        const key = scopeKey(route.protocol, reached)
        const into = mounts.get(key) ?? []
        into.push({ from: scope, path: route.path })
        mounts.set(key, into)
      }
    }
  }

  const prefixes = new ScopePrefixes(mounts)
  const routes = new Map<SymbolId, Map<string, Route>>()
  for (const { server, scope, route } of endpoints) {
    for (const prefix of prefixes.of(route.protocol, scope)) {
      const path = joinedPath(route.protocol, prefix, route.path)
      if (path === null) continue
      const written: Route = { protocol: route.protocol, method: route.method, path }
      const own = routes.get(server) ?? new Map<string, Route>()
      own.set(routeKey(written), written)
      routes.set(server, own)
    }
  }
  return new Map(
    [...routes].map(([server, own]) => [server, [...own.values()].sort(compareRoutes)]),
  )
}

/** The Symbol a route's `on` names at the top of the declaring Symbol's file, else the Symbol itself. */
function scopeOf(
  declaring: SymbolId,
  on: string | undefined,
  byId: ReadonlyMap<SymbolId, IRSymbol>,
): SymbolId {
  if (on === undefined) return declaring
  const parts = symbolIdParts(declaring)
  const named = parts === null ? null : trySymbolId({ ...parts, qualifiedName: on })
  return named !== null && byId.has(named) ? named : declaring
}

function mountedSymbols(symbol: IRSymbol, name: string): SymbolId[] {
  const reached = new Set<SymbolId>()
  for (const call of symbol.calls) {
    if (call.target === name && call.resolved != null) reached.add(call.resolved)
  }
  return [...reached]
}

function scopeKey(protocol: EndpointProtocol, scope: SymbolId): string {
  return `${protocol} ${scope}`
}

function joinedPath(protocol: EndpointProtocol, prefix: string, path: string): string | null {
  if (protocol === "http") return joinHttpPaths(prefix, path)
  const joined = joinTrpcPaths(prefix, path)
  // A procedure no router serves has no path a client can name.
  return joined === "" ? null : joined
}

/**
 * The prefixes a scope is served under: one for each way down the mounts from a scope nothing
 * mounts, the root's prefix empty. A mount that would reach a scope through itself is not followed.
 */
class ScopePrefixes {
  readonly #mounts: ReadonlyMap<string, readonly Mount[]>
  readonly #settled = new Map<string, readonly string[]>()

  constructor(mounts: ReadonlyMap<string, readonly Mount[]>) {
    this.#mounts = mounts
  }

  of(protocol: EndpointProtocol, scope: SymbolId): readonly string[] {
    return this.#prefixes(protocol, scope, new Set()).prefixes
  }

  /** `cut` says a mount was left because it closed a ring through the scopes being walked. */
  #prefixes(
    protocol: EndpointProtocol,
    scope: SymbolId,
    walking: Set<SymbolId>,
  ): { prefixes: readonly string[]; cut: boolean } {
    const key = scopeKey(protocol, scope)
    const settled = this.#settled.get(key)
    if (settled !== undefined) return { prefixes: settled, cut: false }
    const into = this.#mounts.get(key)
    if (into === undefined) return { prefixes: [""], cut: false }
    walking.add(scope)
    const prefixes = new Set<string>()
    let cut = false
    for (const { from, path } of into) {
      if (walking.has(from)) {
        cut = true
        continue
      }
      const outer = this.#prefixes(protocol, from, walking)
      cut ||= outer.cut
      for (const prefix of outer.prefixes) {
        const joined =
          protocol === "http" ? joinHttpPaths(prefix, path) : joinTrpcPaths(prefix, path)
        if (joined !== null) prefixes.add(joined)
      }
    }
    walking.delete(scope)
    const written = [...prefixes].sort(compareCodeUnit)
    // What a ring left out depends on where the walk entered it.
    if (!cut) this.#settled.set(key, written)
    return { prefixes: written, cut }
  }
}

function routeKey(route: Route): string {
  return `${route.protocol} ${route.method} ${route.path}`
}

export function compareRoutes(a: Route, b: Route): number {
  return (
    compareCodeUnit(a.protocol, b.protocol) ||
    compareCodeUnit(a.path, b.path) ||
    compareCodeUnit(a.method, b.method)
  )
}

interface ServedRoute {
  readonly server: SymbolId
  readonly method: string
  readonly path: string
  readonly read: ReadRoute | null
}

type EndpointIndex = ReadonlyMap<EndpointProtocol, readonly ServedRoute[]>

function indexEndpoints(served: ReadonlyMap<SymbolId, readonly Route[]>): EndpointIndex {
  const index = new Map<EndpointProtocol, ServedRoute[]>()
  for (const [server, routes] of served) {
    for (const { protocol, method, path } of routes) {
      const read = protocol === "http" ? readRoutePath(path) : null
      if (protocol === "http" && read === null) continue
      const list = index.get(protocol) ?? []
      list.push({ server, method, path, read })
      index.set(protocol, list)
    }
  }
  return index
}

function withServers(symbol: IRSymbol, endpoints: EndpointIndex): Effect[] {
  let changed = false
  const effects = symbol.effects.map((effect) => {
    if (effect.request === undefined || effect.propagated === true) return effect
    const servedBy = serversOf(effect.request, symbol.id, endpoints)
    if (servedBy.length === 0) return effect
    changed = true
    return { ...effect, request: { ...effect.request, servedBy } }
  })
  return changed ? effects : symbol.effects
}

/** The Symbols serving the routes the request matches most closely, the sender aside. */
function serversOf(
  request: EndpointRequest,
  sender: SymbolId,
  endpoints: EndpointIndex,
): SymbolId[] {
  const candidates = (endpoints.get(request.protocol) ?? []).filter(
    ({ server, method }) =>
      server !== sender && (request.method === ANY || method === ANY || method === request.method),
  )
  const servers = new Set<SymbolId>()
  if (request.protocol === "trpc") {
    for (const { server, path } of candidates) if (path === request.path) servers.add(server)
  } else {
    const path = splitHttpPath(request.path)
    if (path === null) return []
    let best = 0
    for (const { server, read } of candidates) {
      const score = read === null ? -1 : httpMatchScore(path, read)
      if (score < 0 || score < best) continue
      if (score > best) servers.clear()
      best = score
      servers.add(server)
    }
  }
  return [...servers].sort(compareCodeUnit)
}

/**
 * The Dependencies a Document's requests say: one from each kept Symbol to each Symbol a request of
 * its own lists as serving it, naming the least effect among its requests that do.
 */
export function requestDependencies(symbols: readonly IRSymbol[]): Dependency[] {
  const dependencies: Dependency[] = []
  for (const symbol of symbols) {
    if (symbol.dropped) continue
    const effectOf = new Map<SymbolId, string>()
    for (const effect of symbol.effects) {
      if (effect.propagated === true) continue
      for (const server of effect.request?.servedBy ?? []) {
        const named = effectOf.get(server)
        if (named === undefined || effect.id < named) effectOf.set(server, effect.id)
      }
    }
    for (const [server, effect] of effectOf) {
      dependencies.push({ from: symbol.id, to: server, via: "http", direction: "outbound", effect })
    }
  }
  return dependencies.sort((a, b) => compareCodeUnit(a.from, b.from) || compareCodeUnit(a.to, b.to))
}

/** A request from one Symbol to one that serves it, at the line of the effect that sends it. */
export interface RequestEdge {
  from: SymbolId
  to: SymbolId
  line: number
}

export function reconstructRequestEdgesFromIR(ir: Pick<IR, "symbols">): RequestEdge[] {
  const edges: RequestEdge[] = []
  for (const symbol of ir.symbols) {
    for (const effect of symbol.effects) {
      if (effect.propagated === true || effect.line === undefined) continue
      for (const to of effect.request?.servedBy ?? []) {
        edges.push({ from: symbol.id, to, line: effect.line })
      }
    }
  }
  return edges.sort(
    (a, b) => compareCodeUnit(a.from, b.from) || compareCodeUnit(a.to, b.to) || a.line - b.line,
  )
}
