import {
  type DeclaredProtocol,
  type Dependency,
  type Effect,
  type EndpointRequest,
  type IR,
  type Symbol as IRSymbol,
  isTestCode,
  type MountDeclaration,
  type ReceiverReading,
  type Route,
  type RouteDeclaration,
  type SymbolId,
} from "@aburi/types"
import { readsReceiver } from "../call-site"
import {
  type ClassesHolding,
  type Reference,
  type ResolvedReferences,
  referenceKey,
} from "../callgraph"
import { compareCodeUnit } from "../order"
import {
  compareMatchScores,
  compareSegmentsMatched,
  httpMatchScore,
  type MatchScore,
  type ReadRoute,
  readRoutePath,
} from "./endpoint-match"
import {
  ANY,
  joinHttpPaths,
  joinTrpcPaths,
  routePattern,
  splitHttpPath,
  UNKNOWN_HTTP_PREFIX,
} from "./endpoint-path"

export interface MatchEndpointsInput {
  /** Sorted by id, their calls resolved, their effects propagated and their test files marked. */
  readonly symbols: readonly IRSymbol[]
  /** What each kept Symbol's framework plugin declares, spelled as the Document spells it. */
  readonly routeDeclarations: ReadonlyMap<SymbolId, readonly RouteDeclaration[]>
  /** The kept Symbol each name of `routeReferences` binds where it is written. */
  readonly references: ResolvedReferences
  /** The classes of `classMembers` whose instances have each method. */
  readonly classesHolding: ClassesHolding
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
  const { served, unplaced } = composeRoutes(input)
  const endpoints = input.match ? indexEndpoints(served, input.symbols) : null
  const symbols = input.symbols.map((symbol) => {
    if (symbol.dropped) return symbol
    const routes = served.get(symbol.id)
    const effects = endpoints === null ? symbol.effects : withServers(symbol, endpoints)
    if (routes === undefined && !unplaced.has(symbol.id) && effects === symbol.effects) {
      return symbol
    }
    return {
      ...symbol,
      effects,
      ...(routes === undefined ? {} : { routes }),
      ...(unplaced.has(symbol.id) ? { unplacedRoutes: true as const } : {}),
    }
  })
  return { symbols, dependencies: requestDependencies(symbols) }
}

/** What each Symbol's declarations bind elsewhere: the scopes they are on and what they mount. */
export function routeReferences(
  declarations: ReadonlyMap<SymbolId, readonly RouteDeclaration[]>,
): Map<SymbolId, Reference[]> {
  const references = new Map<SymbolId, Reference[]>()
  for (const [id, declared] of declarations) {
    const referred = new Map<string, Reference>()
    for (const declaration of declared) {
      if (declaration.on !== undefined) referred.set(declaration.on, declaration.on)
      const named = declaration.kind === "mount" ? [mountedBy(declaration)] : handlers(declaration)
      for (const reference of named) referred.set(referenceKey(reference), reference)
    }
    if (referred.size > 0) references.set(id, inKeyOrder(referred))
  }
  return references
}

/** What may answer an endpoint: its handler, or the class the handler is a member of. */
function handlers(declaration: RouteDeclaration): Reference[] {
  if (declaration.kind !== "endpoint" || declaration.protocol !== "http") return []
  const { handler } = declaration
  if (handler === undefined) return []
  if (readsReceiver(declaration)) return [memberOfHeld(handler, declaration)]
  const member = handler.lastIndexOf(".")
  return member < 0 ? [handler] : [handler, handler.slice(0, member)]
}

function mountedBy(declaration: MountDeclaration): Reference {
  const { name, module } = declaration
  if (module !== undefined) return { module, name }
  return readsReceiver(declaration) ? memberOfHeld(name, declaration) : name
}

function memberOfHeld(name: string, { receiverType, receiverCall }: ReceiverReading): Reference {
  return {
    name,
    ...(receiverType === undefined ? {} : { receiverType }),
    ...(receiverCall === undefined ? {} : { receiverCall }),
  }
}

function inKeyOrder<T>(entries: ReadonlyMap<string, T>): T[] {
  return [...entries].sort(([a], [b]) => compareCodeUnit(a, b)).map(([, value]) => value)
}

/** The classes that say where they are served, and the methods serving wherever one has them. */
export function routeClassMembers(
  declarations: ReadonlyMap<SymbolId, readonly RouteDeclaration[]>,
): { classes: SymbolId[]; methods: SymbolId[] } {
  const having = (says: (declaration: RouteDeclaration) => boolean): SymbolId[] =>
    [...declarations]
      .filter(([, declared]) => declared.some(says))
      .map(([id]) => id)
      .sort(compareCodeUnit)
  return {
    classes: having((each) => each.kind === "scope" && each.at !== undefined),
    methods: having((each) => each.kind === "endpoint" && each.member === true),
  }
}

interface Mount {
  readonly from: SymbolId
  readonly path: string
  /** Whether the path stands in for the prefix the mounted scope says. */
  readonly replacesPrefix: boolean
}

interface Endpoint {
  readonly server: SymbolId
  readonly scope: SymbolId
  readonly protocol: DeclaredProtocol
  readonly method: string
  readonly path: string
  readonly fallback: boolean
}

interface ComposedRoutes {
  /** Each kept Symbol's routes, every prefix the scopes it is served in are mounted under applied. */
  readonly served: ReadonlyMap<SymbolId, Route[]>
  /** The kept Symbols a plugin declares an endpoint for that no path was found for. */
  readonly unplaced: ReadonlySet<SymbolId>
}

function composeRoutes({
  symbols,
  routeDeclarations: declarations,
  references,
  classesHolding,
}: MatchEndpointsInput): ComposedRoutes {
  const declaring = symbols.flatMap((symbol) => {
    const declared = symbol.dropped ? undefined : declarations.get(symbol.id)
    return declared === undefined ? [] : [{ symbol, declared }]
  })
  // The declaring Symbol's own scope, or the Symbol the name it is on binds there.
  const boundScope = (symbol: IRSymbol, on: string | undefined): SymbolId | null =>
    on === undefined ? symbol.id : (references.get(symbol.id)?.get(on) ?? null)

  const roots = new Set<string>()
  const placed = new Map<string, Set<string>>()
  const scopes = new Set<string>()
  const ownPrefixes = new Map<string, string>()
  for (const { symbol, declared } of declaring) {
    for (const declaration of declared) {
      if (declaration.kind !== "scope") continue
      const scope = boundScope(symbol, declaration.on)
      if (scope === null) continue
      const key = scopeKey(declaration.protocol, scope)
      scopes.add(key)
      if (declaration.root === true) roots.add(key)
      if (declaration.prefix !== undefined) ownPrefixes.set(key, declaration.prefix)
      if (declaration.at === undefined) continue
      const paths = placed.get(key) ?? new Set()
      for (const path of declaration.at) paths.add(path)
      placed.set(key, paths)
    }
  }
  // A name a route is registered on is a router or an app only where a plugin says one is.
  const scopeOf = (symbol: IRSymbol, declaration: RouteDeclaration): SymbolId | null => {
    const scope = boundScope(symbol, declaration.on)
    if (scope === null || declaration.on === undefined) return scope
    return scopes.has(scopeKey(declaration.protocol, scope)) ? scope : null
  }

  const inTests = testSymbols(symbols)
  const mounts = new Map<string, Mount[]>()
  const serving = new Set<string>()
  const mountAt = (protocol: DeclaredProtocol, reached: SymbolId, mount: Mount): void => {
    serving.add(scopeKey(protocol, mount.from))
    const key = scopeKey(protocol, reached)
    mounts.set(key, [...(mounts.get(key) ?? []), mount])
  }
  // A test that registers the application's own says nothing of where the application does.
  const reachedBy = (symbol: IRSymbol, reference: Reference): SymbolId | null => {
    const reached = references.get(symbol.id)?.get(referenceKey(reference)) ?? null
    return reached !== null && inTests.has(symbol.id) && !inTests.has(reached) ? null : reached
  }
  const kinds = new Map(symbols.map(({ id, kind }) => [id, kind]))
  // A method a class inherits from a package has no Symbol, so the class answers in its place.
  const answering = (symbol: IRSymbol, declaration: RouteDeclaration): SymbolId | null => {
    const [handler, owner] = handlers(declaration)
    const reached = handler === undefined ? null : reachedBy(symbol, handler)
    if (reached !== null || owner === undefined) return reached
    const holder = reachedBy(symbol, owner)
    return holder !== null && kinds.get(holder) === "class" ? holder : null
  }
  const endpoints: Endpoint[] = []
  // Routes that every method of leads to a scope, whose own routes say what answers there.
  const handedOn: Endpoint[] = []
  const unplaced = new Set<SymbolId>()
  for (const { symbol, declared } of declaring) {
    for (const declaration of declared) {
      if (declaration.kind === "scope") continue
      if (declaration.kind === "endpoint" && declaration.member === true) {
        const { protocol, method, path } = declaration
        const fallback = protocol === "http" && declaration.fallback === true
        for (const scope of classesHolding.get(symbol.id) ?? []) {
          // A class of another protocol's, or one a drop rule removed, serves nothing of this one.
          if (!placed.has(scopeKey(protocol, scope))) continue
          endpoints.push({ server: symbol.id, scope, protocol, method, path, fallback })
        }
        continue
      }
      const scope = scopeOf(symbol, declaration)
      if (scope === null) {
        if (declaration.kind === "endpoint") unplaced.add(symbol.id)
        continue
      }
      if (declaration.kind === "endpoint") {
        const { protocol, method, path } = declaration
        const fallback = protocol === "http" && declaration.fallback === true
        const server = answering(symbol, declaration) ?? symbol.id
        const isScope = server !== scope && method === ANY && scopes.has(scopeKey(protocol, server))
        const kept = isScope ? handedOn : endpoints
        kept.push({ server, scope, protocol, method, path, fallback })
        continue
      }
      const reached = reachedBy(symbol, mountedBy(declaration))
      if (reached === null) continue
      const { protocol, path, replacesPrefix = false } = declaration
      mountAt(protocol, reached, { from: scope, path, replacesPrefix })
    }
  }

  for (const { protocol, scope } of [...endpoints, ...handedOn]) {
    serving.add(scopeKey(protocol, scope))
  }
  for (const endpoint of handedOn) {
    const { protocol, server, scope, path } = endpoint
    // One no route is read of, as a class that takes each request whole, answers for itself.
    if (!serving.has(scopeKey(protocol, server))) endpoints.push(endpoint)
    else mountAt(protocol, server, { from: scope, path, replacesPrefix: false })
  }

  const prefixes = new ScopePrefixes({ mounts, roots, placed, ownPrefixes })
  const routes = new Map<SymbolId, Map<string, Route>>()
  for (const { server, scope, protocol, method, path, fallback } of endpoints) {
    const placed = prefixes
      .of(protocol, scope)
      .map((prefix) => joinedPath(protocol, prefix, path))
      .filter((joined) => joined !== null)
    if (placed.length === 0) unplaced.add(server)
    for (const joined of placed) {
      const written: Route = {
        protocol,
        method,
        path: joined,
        ...(fallback ? { fallback: true as const } : {}),
      }
      const own = routes.get(server) ?? new Map<string, Route>()
      // Registered both ways at one path, the Symbol answers there whatever else does.
      if (!(fallback && own.has(routeKey(written)))) own.set(routeKey(written), written)
      routes.set(server, own)
    }
  }
  const served = new Map(
    [...routes].map(([server, own]) => [server, [...own.values()].sort(compareRoutes)]),
  )
  return { served, unplaced }
}

function scopeKey(protocol: DeclaredProtocol, scope: SymbolId): string {
  return `${protocol} ${scope}`
}

function joinedPrefix(protocol: DeclaredProtocol, prefix: string, path: string): string | null {
  return protocol === "http" ? joinHttpPaths(prefix, path) : joinTrpcPaths(prefix, path)
}

function joinedPath(protocol: DeclaredProtocol, prefix: string, path: string): string | null {
  const joined = joinedPrefix(protocol, prefix, path)
  // A procedure no router serves has no path a client can name.
  return joined === "" ? null : joined
}

/**
 * The prefixes a scope is served under: one for each way down the mounts from a scope no mount
 * reaches. A mount that would reach a scope through itself is not followed, and a scope reached
 * only through such rings is placed as one no mount reaches. Such a scope is served at the root
 * where a plugin declares it a root; otherwise a mount the scan could not read may place it
 * anywhere, which over HTTP is a prefix no file says and over tRPC, whose paths have no spelling for
 * one, no path at all. A scope a plugin places itself is served there too, and nowhere else. The
 * prefix a scope says of itself follows each, but one a mount stands in for.
 */
class ScopePrefixes {
  readonly #mounts: ReadonlyMap<string, readonly Mount[]>
  readonly #roots: ReadonlySet<string>
  readonly #placed: ReadonlyMap<string, ReadonlySet<string>>
  readonly #ownPrefixes: ReadonlyMap<string, string>
  readonly #settled = new Map<string, readonly string[]>()

  constructor(scopes: {
    readonly mounts: ReadonlyMap<string, readonly Mount[]>
    readonly roots: ReadonlySet<string>
    readonly placed: ReadonlyMap<string, ReadonlySet<string>>
    readonly ownPrefixes: ReadonlyMap<string, string>
  }) {
    this.#mounts = scopes.mounts
    this.#roots = scopes.roots
    this.#placed = scopes.placed
    this.#ownPrefixes = scopes.ownPrefixes
  }

  of(protocol: DeclaredProtocol, scope: SymbolId): readonly string[] {
    return this.#prefixes(protocol, scope, new Set()).prefixes
  }

  #unmounted(protocol: DeclaredProtocol, scope: SymbolId): readonly string[] {
    const key = scopeKey(protocol, scope)
    if (this.#roots.has(key)) return [""]
    if (this.#placed.has(key)) return []
    return protocol === "http" ? [UNKNOWN_HTTP_PREFIX] : []
  }

  /** `cut` holds the scopes being walked that a mount was left at, as it closed a ring through them. */
  #prefixes(
    protocol: DeclaredProtocol,
    scope: SymbolId,
    walking: Set<SymbolId>,
  ): { prefixes: readonly string[]; cut: ReadonlySet<SymbolId> } {
    const key = scopeKey(protocol, scope)
    const settled = this.#settled.get(key)
    if (settled !== undefined) return { prefixes: settled, cut: NO_SCOPES }
    const own = this.#ownPrefixes.get(key)
    const within = (prefix: string): string | null =>
      own === undefined ? prefix : joinedPrefix(protocol, prefix, own)
    const unmounted = (): string[] =>
      this.#unmounted(protocol, scope)
        .map(within)
        .filter((prefix) => prefix !== null)
    const placed = [...(this.#placed.get(key) ?? [])]
      .map(within)
      .filter((prefix) => prefix !== null)
    const into = this.#mounts.get(key)
    if (into === undefined) return { prefixes: [...unmounted(), ...placed], cut: NO_SCOPES }
    walking.add(scope)
    const prefixes = new Set<string>(placed)
    const cut = new Set<SymbolId>()
    for (const { from, path, replacesPrefix } of into) {
      if (walking.has(from)) {
        cut.add(from)
        continue
      }
      const outer = this.#prefixes(protocol, from, walking)
      for (const ring of outer.cut) cut.add(ring)
      for (const prefix of outer.prefixes) {
        const mounted = joinedPrefix(protocol, prefix, path)
        const joined = mounted === null || replacesPrefix ? mounted : within(mounted)
        if (joined !== null) prefixes.add(joined)
      }
    }
    walking.delete(scope)
    const ringed = cut.size > 0
    // Reached only through rings that close at it, the scope is placed as one no mount reaches; a
    // ring closing further up the walk places it through the scope it closes at.
    const closesHere = cut.delete(scope)
    const written =
      prefixes.size === 0 && closesHere && cut.size === 0
        ? unmounted()
        : [...prefixes].sort(compareCodeUnit)
    // What a ring left out depends on where the walk entered it.
    if (!ringed) this.#settled.set(key, written)
    return { prefixes: written, cut }
  }
}

const NO_SCOPES: ReadonlySet<SymbolId> = new Set()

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
  readonly fallback: boolean
  readonly read: ReadRoute | null
  readonly inTests: boolean
}

function testSymbols(symbols: readonly IRSymbol[]): ReadonlySet<SymbolId> {
  return new Set(symbols.flatMap((symbol) => (isTestCode(symbol) ? [symbol.id] : [])))
}

type EndpointIndex = ReadonlyMap<string, readonly ServedRoute[]>

function indexEndpoints(
  served: ReadonlyMap<SymbolId, readonly Route[]>,
  symbols: readonly IRSymbol[],
): EndpointIndex {
  const inTests = testSymbols(symbols)
  const index = new Map<string, ServedRoute[]>()
  for (const [server, routes] of served) {
    for (const { protocol, method, path, fallback } of routes) {
      const read = protocol === "http" ? readRoutePath(path) : null
      if (protocol === "http" && read === null) continue
      const list = index.get(protocol) ?? []
      list.push({
        server,
        method,
        path,
        fallback: fallback === true,
        read,
        inTests: inTests.has(server),
      })
      index.set(protocol, list)
    }
  }
  return index
}

type Servers = (request: EndpointRequest, sender: IRSymbol) => SymbolId[]

export interface RecordedRouteMatcher {
  /** The Symbols serving a request, as the scan matches it against the routes a Document records. */
  readonly serversOf: Servers
  /** Those and the catch-alls beside them, which a Document of an earlier version lists as well. */
  readonly serversOrCatchAllsOf: Servers
}

export function recordedRouteMatcher(symbols: readonly IRSymbol[]): RecordedRouteMatcher {
  const served = new Map<SymbolId, readonly Route[]>()
  for (const symbol of symbols) {
    if (!symbol.dropped && symbol.routes !== undefined) served.set(symbol.id, symbol.routes)
  }
  const endpoints = indexEndpoints(served, symbols)
  return {
    serversOf: (request, sender) => serversOf(request, sender, endpoints),
    serversOrCatchAllsOf: (request, sender) =>
      serversOf(request, sender, endpoints, compareSegmentsMatched),
  }
}

function withServers(symbol: IRSymbol, endpoints: EndpointIndex): Effect[] {
  let changed = false
  const effects = symbol.effects.map((effect) => {
    if (effect.request === undefined || effect.propagated === true) return effect
    const servedBy = serversOf(effect.request, symbol, endpoints)
    if (servedBy.length === 0) return effect
    changed = true
    return { ...effect, request: { ...effect.request, servedBy } }
  })
  return changed ? effects : symbol.effects
}

/**
 * The Symbols serving the routes the request matches most closely, the sender aside: a request to
 * a route the sender serves itself is to the sender, and joins no other Symbol's looser route. A
 * route a test file registers serves only a request a test file sends, and a fallback only one whose
 * method no other of the closest routes at its path names.
 */
function serversOf(
  request: EndpointRequest,
  sender: IRSymbol,
  endpoints: EndpointIndex,
  compare: (a: MatchScore, b: MatchScore) => number = compareMatchScores,
): SymbolId[] {
  const fromTest = isTestCode(sender)
  const candidates = (endpoints.get(request.protocol) ?? []).filter(
    ({ method, inTests }) => (fromTest || !inTests) && methodsMeet(request.method, method),
  )
  const servers = new Set<SymbolId>()
  if (request.protocol === "trpc") {
    for (const { server, path } of candidates) if (path === request.path) servers.add(server)
  } else if (request.protocol === "http") {
    const path = splitHttpPath(request.path)
    if (path === null) return []
    let best: MatchScore | null = null
    let closest: ServedRoute[] = []
    for (const candidate of candidates) {
      const score = candidate.read === null ? null : httpMatchScore(path, candidate.read)
      if (score === null) continue
      const compared = best === null ? 1 : compare(score, best)
      if (compared < 0) continue
      if (compared > 0) closest = []
      best = score
      closest.push(candidate)
    }
    const named = closest.filter((route) => !route.fallback && route.method === request.method)
    const answered = new Set(named.map((route) => routePattern(route.path)))
    for (const route of closest) {
      if (!(route.fallback && answered.has(routePattern(route.path)))) servers.add(route.server)
    }
  }
  servers.delete(sender.id)
  return [...servers].sort(compareCodeUnit)
}

function methodsMeet(requested: string, served: string): boolean {
  return requested === ANY || served === ANY || requested === served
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

/**
 * Whether a route serves a request at all, as the matcher reads both, ahead of choosing the closest
 * of the routes that do: the protocol, the method, and the path.
 */
export function routeServesRequest(route: Route, request: EndpointRequest): boolean {
  if (route.protocol !== request.protocol || !methodsMeet(request.method, route.method))
    return false
  if (request.protocol === "trpc") return route.path === request.path
  if (request.protocol !== "http") return false
  const path = splitHttpPath(request.path)
  const read = readRoutePath(route.path)
  return path !== null && read !== null && httpMatchScore(path, read) !== null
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
