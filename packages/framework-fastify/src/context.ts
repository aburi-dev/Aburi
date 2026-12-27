import {
  compareCodeUnit,
  declaratorValue,
  loadedModule,
  middlewareNames,
  type SyntaxNode,
  statementCall,
} from "@aburi/core"
import type { RouteDeclaration } from "@aburi/types"
import { endpointsOf, mountsOf, type Place } from "./endpoints"
import { providerAliasOf } from "./instances"
import { namesWithin } from "./names"
import { joinPath, joinPrefix } from "./paths"
import {
  chainRoot,
  type HookTable,
  handedOn,
  MIDDLEWARE_HOOKS,
  type Names,
  type PluginBody,
  REQUEST_HOOKS,
  type RegisterRegistration,
  type Registration,
  type RouteReading,
  registrationsOn,
} from "./registrations"
import { bodyStatements, declaredNames, isVariableDeclaration, uniqueBy } from "./syntax"

/** A route a context serves, under the path its prefixes give it. */
export interface Served {
  /** The route's method, lower-case, or `not-found` for the handler of unmatched requests. */
  readonly method: string
  readonly path: string
  /** What Fastify runs ahead of the handler, in the order it runs it. */
  readonly middleware: readonly string[]
  /** What Fastify calls for the route through a name: its hooks, the context's, and its handler. */
  readonly references: readonly SyntaxNode[]
}

export interface ContextReading {
  /** Ordered by path, then method: Fastify finds a route by both, whatever order it was added in. */
  readonly served: readonly Served[]
  /** What the context hands Fastify to call through a name, beside its routes'. */
  readonly references: readonly SyntaxNode[]
  /** Each plugin registered by reference after its prefix, in the order they load. */
  readonly registered: readonly string[]
  /** What the Symbol serves and mounts, each declaration once. */
  readonly routes: readonly RouteDeclaration[]
}

/**
 * A context Fastify makes for an instance or a plugin. Its hooks, once every plugin has loaded,
 * are the hooks Fastify gives each of its routes.
 */
export interface Context {
  readonly prefix: string
  readonly hooks: Map<string, SyntaxNode[]>
  /** The contexts made under it so far, which a hook it adds from now on reaches too. */
  readonly children: Context[]
  /** The functions that have run in it: what one registers twice is no more than it registers once. */
  readonly loaded: Set<SyntaxNode>
}

const OWN_SCOPE: Place = { on: undefined, prefix: "" }

/** What a registration is made on, and among which names. */
export interface Loading {
  readonly context: Context
  readonly place: Place
  readonly names: Names
}

interface ServedAt {
  readonly route: RouteReading
  readonly notFound: boolean
  readonly context: Context
}

/** What a Symbol collects while registrations load: the routes they serve and what they call. */
export interface Sink {
  readonly served: ServedAt[]
  readonly references: SyntaxNode[]
  /** Each plugin it registers by reference after its prefix, in the order they load. */
  readonly registered: string[]
  /** Its routes and mounts, as the scopes they are in declare them. */
  readonly routes: RouteDeclaration[]
}

export function newSink(): Sink {
  return { served: [], references: [], registered: [], routes: [] }
}

export function rootContext(): Context {
  return { prefix: "", hooks: new Map(), children: [], loaded: new Set() }
}

/** An instance the declaring Symbol makes or is handed, and what the module's names bind. */
export function ownInstance(names: Names): Loading {
  return { context: rootContext(), place: OWN_SCOPE, names }
}

/** What a Symbol that hands `plugin` on collects: it serves whatever that serves. */
export function handingOn(plugin: SyntaxNode, names: Names): Sink {
  return {
    ...newSink(),
    references: [plugin],
    routes: mountsOf(plugin, null, OWN_SCOPE, names),
  }
}

/** How a module's plugins load. */
export interface Loader {
  /** Where a plugin the module declares by name collects what it serves. */
  mountOf(name: string): Sink
  /** Whether that plugin registers anything, itself or through a function it hands its instance. */
  registers(name: string): boolean
  /** The functions being loaded, each inside the one before it. */
  readonly loading: Set<SyntaxNode>
}

/**
 * Loads registrations as Fastify does, in the order written, each plugin before the statement
 * after its `register`. A plugin written in place serves its routes into the sink of the code it
 * is written in; one declared by name serves them into its own.
 */
export function load(
  registrations: readonly Registration[],
  at: Loading,
  sink: Sink,
  loader: Loader,
): void {
  const { context, place } = at
  for (const registration of registrations) {
    switch (registration.kind) {
      case "route":
        sink.routes.push(...endpointsOf(registration.route, place))
        sink.served.push({ route: registration.route, notFound: false, context })
        break
      case "not-found-handler":
        sink.served.push({ route: registration.route, notFound: true, context })
        break
      case "hook":
        addHook(context, registration.hook, registration.handlers)
        sink.references.push(...registration.handlers)
        break
      case "error-handler":
        sink.references.push(...registration.handlers)
        break
      case "register":
        loadPlugin(registration, at, sink, loader)
        break
      default:
        registration satisfies never
    }
  }
}

function loadPlugin(
  registration: RegisterRegistration,
  { context, place, names }: Loading,
  sink: Sink,
  loader: Loader,
): void {
  const { body, plugin, wrapped, called } = registration
  // `fastify-plugin` runs the plugin in its parent's context, so its prefix option is ignored.
  const own = wrapped ? null : registration.prefix
  if (body?.name !== null) {
    sink.routes.push(...mountsOf(plugin, own, place, names))
    if (!called) {
      sink.references.push(plugin)
      sink.registered.push(...registeredEntries(registration, joinPrefix(context.prefix, own)))
    }
  }
  if (body === null) return
  // Any function may be handed a value of a name another registers on, a visitor's node or a
  // parser's state, so one that comes to no registration is not followed.
  if (called && body.name !== null && !loader.registers(body.name)) return
  const into = wrapped ? context : childOf(context, joinPrefix(context.prefix, own))
  if (body.name === null) {
    const within = { on: place.on, prefix: joinPrefix(place.prefix, own) }
    loadBody(body, into, within, () => sink, loader)
  } else {
    loadDeclared(body, body.name, into, loader)
  }
}

/** Loads a plugin the module declares by name into `context`, collecting what it serves apart. */
export function loadDeclared(
  body: PluginBody,
  name: string,
  context: Context,
  loader: Loader,
): void {
  loadBody(body, context, OWN_SCOPE, () => loader.mountOf(name), loader)
}

function loadBody(
  body: PluginBody,
  context: Context,
  place: Place,
  sinkOf: () => Sink,
  loader: Loader,
): void {
  if (loader.loading.has(body.fn) || context.loaded.has(body.fn)) return
  context.loaded.add(body.fn)
  loader.loading.add(body.fn)
  const { names, registrations } = readBody(body)
  load(registrations, { context, place, names }, sinkOf(), loader)
  loader.loading.delete(body.fn)
}

/**
 * A plugin registered by reference, after its full prefix and with the options it is handed. The
 * prefix is written as one string literal, as a route's path is.
 */
function registeredEntries({ plugin, options }: RegisterRegistration, prefix: string): string[] {
  const lead = JSON.stringify(prefix === "" ? "register" : `register ${prefix}`)
  const handed = options === null ? "" : `, ${options}`
  return pluginNames(plugin).map((name) => `${lead} ${name}${handed}`)
}

/** A plugin's name as a middleware's is spelled, an awaited `import` as Fastify awaits one itself. */
function pluginNames(plugin: SyntaxNode): string[] {
  const loaded = loadedModule(plugin)
  if (loaded?.by !== "import") return middlewareNames([plugin])
  const member = loaded.name === "" ? "" : `.${loaded.name}`
  return [`import(${JSON.stringify(loaded.module)})${member}`]
}

function childOf(parent: Context, prefix: string): Context {
  const child: Context = { prefix, hooks: new Map(parent.hooks), children: [], loaded: new Set() }
  parent.children.push(child)
  return child
}

// Fastify adds a hook once the plugins registered before it have loaded, to the context and to
// every context made under it by then, so a child's own hook runs ahead of one its parent adds later.
function addHook(context: Context, hook: string, handlers: readonly SyntaxNode[]): void {
  context.hooks.set(hook, [...(context.hooks.get(hook) ?? []), ...handlers])
  for (const child of context.children) addHook(child, hook, handlers)
}

/** What a plugin's body registers on the instance it is handed, and the names it is written among. */
export interface BodyReading {
  readonly names: Names
  readonly registrations: readonly Registration[]
}

const bodies = new WeakMap<SyntaxNode, BodyReading>()

/** The reading of a plugin's body, made once however many places load it. */
export function readBody({ fn, instance, names: around }: PluginBody): BodyReading {
  const known = bodies.get(fn)
  if (known !== undefined) return known
  const names = namesWithin(around, fn)
  const registrations = statementRegistrations(bodyStatements(fn), new Set([instance]), names)
  const reading = { names, registrations }
  bodies.set(fn, reading)
  return reading
}

/**
 * The registrations each statement makes on one of `instances`, on a name a statement binds to one
 * through `withTypeProvider`, or through a function it calls with one, in the order the statements
 * make them.
 */
export function statementRegistrations(
  statements: readonly SyntaxNode[],
  instances: ReadonlySet<string>,
  names: Names,
): Registration[] {
  const on = new Set(instances)
  return statements.flatMap((statement) => {
    for (const alias of providerAliases(statement, on)) on.add(alias)
    const call = statementCall(statement)
    if (call === null) return []
    const root = chainRoot(call)
    if (root !== null && on.has(root)) return registrationsOn(call, root, names)
    return handedOn(call, on, names) ?? []
  })
}

/** The names a declaration binds to `withTypeProvider` called on one of `names`. */
export function providerAliases(statement: SyntaxNode, names: ReadonlySet<string>): string[] {
  if (!isVariableDeclaration(statement)) return []
  return declaredNames(statement).filter((name) => {
    const value = declaratorValue(statement, name)
    const of = value === null ? null : providerAliasOf(value)
    return of !== null && names.has(of)
  })
}

/** What the sinks hold once everything has loaded, each route under its context's final hooks. */
export function readingOf(sinks: readonly Sink[]): ContextReading {
  const served = withoutRepeats(
    sinks.map((sink) =>
      sink.served.flatMap(({ route, notFound, context }) =>
        servedRoutes(route, notFound, context.prefix, context.hooks),
      ),
    ),
    ({ method, path, middleware }) => JSON.stringify([method, path, middleware]),
  )
  return {
    served: served.toSorted(
      (a, b) => compareCodeUnit(a.path, b.path) || compareCodeUnit(a.method, b.method),
    ),
    references: sinks.flatMap((sink) => sink.references),
    registered: withoutRepeats(
      sinks.map((sink) => sink.registered),
      (entry) => entry,
    ),
    routes: uniqueBy(
      sinks.flatMap((sink) => sink.routes),
      (route) => JSON.stringify(route),
    ),
  }
}

/**
 * What the lists hold, an item of several of them as often as the one that repeats it most does: a
 * plugin two factories register alike serves what it does for one of them.
 */
function withoutRepeats<T>(lists: readonly (readonly T[])[], keyOf: (item: T) => string): T[] {
  const kept = new Map<string, number>()
  return lists.flatMap((list) => {
    const seen = new Map<string, number>()
    return list.filter((item) => {
      const key = keyOf(item)
      const count = (seen.get(key) ?? 0) + 1
      seen.set(key, count)
      if (count <= (kept.get(key) ?? 0)) return false
      kept.set(key, count)
      return true
    })
  })
}

const NOT_FOUND = "not-found"

function servedRoutes(
  route: RouteReading,
  notFound: boolean,
  prefix: string,
  hooks: HookTable,
): Served[] {
  const middleware = [
    ...MIDDLEWARE_HOOKS.flatMap((hook) => [
      ...middlewareNames(hooks.get(hook) ?? []),
      ...middlewareNames(route.hooks.get(hook) ?? []),
    ]),
    ...route.unread,
  ]
  const references = [
    ...requestHookHandlers(hooks),
    ...requestHookHandlers(route.hooks),
    ...route.others,
    route.handler,
  ]
  const path = notFound ? joinPath(prefix, "") || "/" : joinPath(prefix, route.path)
  return (notFound ? [NOT_FOUND] : route.methods).map((method) => ({
    method,
    path,
    middleware,
    references,
  }))
}

function requestHookHandlers(hooks: HookTable): SyntaxNode[] {
  return [...hooks].flatMap(([hook, handlers]) => (REQUEST_HOOKS.has(hook) ? handlers : []))
}

/**
 * Each served route's middleware after the route, a route that takes none marked by the route
 * alone. The method and path are written as one string literal, so a diff reading the entry as
 * code takes neither for a name that a rename rewrites.
 */
export function routeEntries(served: readonly Served[]): string[] {
  return served.flatMap(({ method, path, middleware }) => {
    const route = JSON.stringify(`${method} ${path}`)
    return middleware.length === 0 ? [route] : middleware.map((name) => `${route} ${name}`)
  })
}
