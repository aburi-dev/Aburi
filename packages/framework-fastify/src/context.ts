import { compareCodeUnit, middlewareNames, type SyntaxNode } from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import type { FastifyImports } from "./imports"
import {
  type HookTable,
  MIDDLEWARE_HOOKS,
  REQUEST_HOOKS,
  type Registration,
  type RouteReading,
  registrationsOn,
} from "./registrations"
import { bodyStatements, statementCall } from "./syntax"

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

const NOT_FOUND = "not-found"

/** The registrations each statement makes on `instance`, in the order the statements make them. */
export function statementRegistrations(
  statements: readonly SyntaxNode[],
  instance: string,
  imports: FastifyImports,
): Registration[] {
  return statements.flatMap((statement) => {
    const call = statementCall(statement)
    return call === null ? [] : registrationsOn(call, instance, imports)
  })
}

/**
 * The hooks a context adds, a plugin it runs through `fastify-plugin` included, since that plugin
 * shares its parent's context. Fastify merges a route's hooks once its context has loaded, so a
 * hook added after a route still runs for it.
 */
export function contextHooks(
  registrations: readonly Registration[],
  imports: FastifyImports,
): HookTable {
  const table = new Map<string, SyntaxNode[]>()
  const add = (from: HookTable): void => {
    for (const [hook, handlers] of from) table.set(hook, [...(table.get(hook) ?? []), ...handlers])
  }
  for (const registration of registrations) {
    if (registration.kind === "hook") add(new Map([[registration.hook, registration.handlers]]))
    if (registration.kind === "register" && registration.wrapped && registration.inline !== null) {
      const { fn, instance } = registration.inline
      add(contextHooks(statementRegistrations(bodyStatements(fn), instance, imports), imports))
    }
  }
  return table
}

export function withHooks(inherited: HookTable, own: HookTable): HookTable {
  const table = new Map<string, readonly SyntaxNode[]>(inherited)
  for (const [hook, handlers] of own) table.set(hook, [...(table.get(hook) ?? []), ...handlers])
  return table
}

/**
 * Every route a context's registrations serve, a plugin written in place under it included.
 * `hooks` are the context's own and those it inherits.
 */
export function readContext(
  registrations: readonly Registration[],
  prefix: string,
  hooks: HookTable,
  imports: FastifyImports,
): ContextReading {
  const served: Served[] = []
  const references: SyntaxNode[] = []
  for (const registration of registrations) {
    switch (registration.kind) {
      case "route":
        served.push(...servedRoutes(registration.route, prefix, hooks))
        break
      case "not-found-handler":
        served.push(...servedRoutes(registration.route, prefix, hooks))
        break
      case "hook":
      case "error-handler":
        references.push(...registration.handlers)
        break
      case "register": {
        const { inline, wrapped } = registration
        if (inline === null) {
          references.push(registration.plugin)
          break
        }
        // `fastify-plugin` runs the plugin in its parent's context, so its prefix option is ignored.
        const own = statementRegistrations(bodyStatements(inline.fn), inline.instance, imports)
        const child = readContext(
          own,
          wrapped ? prefix : joinPrefix(prefix, registration.prefix),
          // Run in its parent's context, the plugin's hooks are its parent's already.
          wrapped ? hooks : withHooks(hooks, contextHooks(own, imports)),
          imports,
        )
        served.push(...child.served)
        references.push(...child.references)
        break
      }
    }
  }
  return {
    served: served.toSorted(
      (a, b) => compareCodeUnit(a.path, b.path) || compareCodeUnit(a.method, b.method),
    ),
    references,
  }
}

export function servedRoutes(route: RouteReading, prefix: string, hooks: HookTable): Served[] {
  const middleware = MIDDLEWARE_HOOKS.flatMap((hook) => [
    ...middlewareNames(hooks.get(hook) ?? []),
    ...middlewareNames(route.hooks.get(hook) ?? []),
  ])
  const references = [
    ...requestHookHandlers(hooks),
    ...requestHookHandlers(route.hooks),
    ...route.others,
    ...(route.handler === null ? [] : [route.handler]),
  ]
  const notFound = route.methods.length === 0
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
 * Each served route's middleware after its method and path, a route that takes none marked by them
 * alone. A space parts them, where other plugins write `:`, since a path holds `:` itself.
 */
export function routeEntries(served: readonly Served[]): string[] {
  return served.flatMap(({ method, path, middleware }) => {
    const route = `${method} ${path}`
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
  return prefix.startsWith("/") ? `${parent}${prefix}` : `${parent}/${prefix}`
}
