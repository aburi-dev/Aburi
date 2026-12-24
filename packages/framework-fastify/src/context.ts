import {
  compareCodeUnit,
  declaratorValue,
  middlewareNames,
  type SyntaxNode,
  statementCall,
} from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import { providerAliasOf } from "./instances"
import {
  chainRoot,
  type FastifyFile,
  type HookTable,
  MIDDLEWARE_HOOKS,
  REQUEST_HOOKS,
  type RegisterRegistration,
  type Registration,
  type RouteReading,
  registrationsOn,
} from "./registrations"
import { bodyStatements } from "./syntax"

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
}

export function newSink(): Sink {
  return { served: [], references: [] }
}

export function rootContext(): Context {
  return { prefix: "", hooks: new Map(), children: [] }
}

/** The file a load reads, and where a plugin it declares by name collects what it serves. */
export interface Loader {
  readonly file: FastifyFile
  mountOf(name: string): Sink
}

/**
 * Loads registrations as Fastify does, in the order written, each plugin before the statement
 * after its `register`. A plugin written in place serves its routes into the sinks of the code it
 * is written in; one declared by name serves them into its own.
 */
export function load(
  registrations: readonly Registration[],
  context: Context,
  sinks: readonly Sink[],
  loader: Loader,
  loading: ReadonlySet<string> = new Set(),
): void {
  for (const registration of registrations) {
    switch (registration.kind) {
      case "route":
      case "not-found-handler": {
        const notFound = registration.kind === "not-found-handler"
        for (const sink of sinks) sink.served.push({ route: registration.route, notFound, context })
        break
      }
      case "hook":
        addHook(context, registration.hook, registration.handlers)
        for (const sink of sinks) sink.references.push(...registration.handlers)
        break
      case "error-handler":
        for (const sink of sinks) sink.references.push(...registration.handlers)
        break
      case "register":
        loadPlugin(registration, context, sinks, loader, loading)
        break
      default:
        registration satisfies never
    }
  }
}

function loadPlugin(
  registration: RegisterRegistration,
  context: Context,
  sinks: readonly Sink[],
  loader: Loader,
  loading: ReadonlySet<string>,
): void {
  const { body } = registration
  if (body?.name !== null) for (const sink of sinks) sink.references.push(registration.plugin)
  if (body === null || (body.name !== null && loading.has(body.name))) return
  // `fastify-plugin` runs the plugin in its parent's context, so its prefix option is ignored.
  const into = registration.wrapped
    ? context
    : childOf(context, joinPrefix(context.prefix, registration.prefix))
  const own = statementRegistrations(bodyStatements(body.fn), body.instance, loader.file)
  if (body.name === null) load(own, into, sinks, loader, loading)
  else load(own, into, [loader.mountOf(body.name)], loader, new Set([...loading, body.name]))
}

function childOf(parent: Context, prefix: string): Context {
  const child: Context = { prefix, hooks: new Map(parent.hooks), children: [] }
  parent.children.push(child)
  return child
}

// Fastify adds a hook once the plugins registered before it have loaded, to the context and to
// every context made under it by then, so a child's own hook runs ahead of one its parent adds later.
function addHook(context: Context, hook: string, handlers: readonly SyntaxNode[]): void {
  context.hooks.set(hook, [...(context.hooks.get(hook) ?? []), ...handlers])
  for (const child of context.children) addHook(child, hook, handlers)
}

/**
 * The registrations each statement makes on `instance`, or on a name a statement binds to it
 * through `withTypeProvider`, in the order the statements make them.
 */
export function statementRegistrations(
  statements: readonly SyntaxNode[],
  instance: string,
  file: FastifyFile,
): Registration[] {
  const names = new Set([instance])
  return statements.flatMap((statement) => {
    for (const alias of providerAliases(statement, names)) names.add(alias)
    const call = statementCall(statement)
    const root = call === null ? null : chainRoot(call)
    return call !== null && root !== null && names.has(root)
      ? registrationsOn(call, root, file)
      : []
  })
}

/** The names a declaration binds to `withTypeProvider` called on one of `names`. */
export function providerAliases(statement: SyntaxNode, names: ReadonlySet<string>): string[] {
  if (statement.type !== "lexical_declaration" && statement.type !== "variable_declaration") {
    return []
  }
  return declaredNames(statement).filter((name) => {
    const value = declaratorValue(statement, name)
    const of = value === null ? null : providerAliasOf(value)
    return of !== null && names.has(of)
  })
}

export function declaredNames(declaration: SyntaxNode): string[] {
  return declaration.namedChildren.flatMap((declarator) => {
    const name =
      declarator?.type === "variable_declarator" ? declarator.childForFieldName("name") : null
    return name?.type === "identifier" ? [name.text] : []
  })
}

/** What the sinks hold once everything has loaded, each route under its context's final hooks. */
export function readingOf(sinks: readonly Sink[]): ContextReading {
  const served = sinks.flatMap((sink) =>
    sink.served.flatMap(({ route, notFound, context }) =>
      servedRoutes(route, notFound, context.prefix, context.hooks),
    ),
  )
  return {
    served: served.toSorted(
      (a, b) => compareCodeUnit(a.path, b.path) || compareCodeUnit(a.method, b.method),
    ),
    references: sinks.flatMap((sink) => sink.references),
  }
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

/** A path under a prefix, joined as Fastify joins them; `/` under a prefix is the prefix. */
export function joinPath(prefix: string, path: string): string {
  if (path === "/" && prefix !== "") return prefix
  if (prefix.endsWith("/") && path.startsWith("/")) return `${prefix}${path.slice(1)}`
  return `${prefix}${path}`
}

/** A plugin's prefix under its parent's, joined as Fastify joins them. */
export function joinPrefix(parent: string, prefix: string | null): string {
  if (prefix === null || prefix === "") return parent
  if (prefix === COMPUTED_TARGET_SEGMENT) return `${parent}${prefix}`
  if (parent.endsWith("/") && prefix.startsWith("/")) return `${parent}${prefix.slice(1)}`
  const separated = prefix.startsWith("/") || parent.endsWith("/")
  return separated ? `${parent}${prefix}` : `${parent}/${prefix}`
}
