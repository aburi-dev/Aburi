import type { Symbol as IRSymbol } from "@aburi/types"
import type { HostKey, Mounts } from "./mounts"
import { isExactUse, type OwnMiddleware } from "./own-middleware"
import { EVERYWHERE, readUsePath, type UsePath } from "./use-path"

/** Said of a registration that wrote its middleware in place, which has no name. */
const UNNAMED = "no longer registered"

/** Middleware as two documents can tell it is the same. */
export interface Guard {
  readonly identity: string
  /** Null for one written in place, which no route can name. */
  readonly name: string | null
}

/** Middleware registered ahead of whatever its host comes to serve, not of one route. */
export interface Registration extends Guard {
  /** As a report names it. */
  readonly said: string
  readonly symbol: IRSymbol
  readonly host: HostKey
  /** Null where the source does not spell it. */
  readonly path: UsePath | null
  /** What of its Symbol it is, for one whose function was edited where it stands. */
  readonly place: string
}

/** The extKinds of a Symbol that puts middleware ahead of other Symbols' routes. */
const MIDDLEWARE_EXT_KIND = /^framework:(?!trpc:)[^:]+:(?:client-)?middleware$/
const REGISTRATION_EXT_KINDS: ReadonlySet<string> = new Set([
  // Express mounts a router and an imported middleware alike: `app.use("/admin", requireAdmin)`.
  "framework:express:mount",
  "framework:sveltekit:handle",
])
const FASTIFY_HOOK = "framework:fastify:hook"
const FASTIFY_PLUGIN = "framework:fastify:plugin"
const FASTIFY_REGISTER = "framework:fastify:register"
const FASTIFY_HOOKS_AHEAD: ReadonlySet<string> = new Set([
  "hook:onRequest",
  "hook:preParsing",
  "hook:preValidation",
  "hook:preHandler",
])
const PATH_LITERAL = "path-literal:"

export function registrationsOf(
  symbol: IRSymbol,
  own: OwnMiddleware,
  mounts: Mounts,
): readonly Registration[] {
  const registered = { symbol, host: mounts.hostOf(symbol) }
  const inPlace = {
    name: null,
    said: UNNAMED,
    identity: `written ${symbol.fingerprint.syntax}`,
    place: "",
  }
  if (symbol.extKind === FASTIFY_REGISTER) {
    return pluginsHooking(symbol, mounts).map((plugin) => ({
      ...registered,
      identity: `plugin ${plugin.name}`,
      name: null,
      said: plugin.name,
      path: EVERYWHERE,
      place: "",
    }))
  }
  if (symbol.extKind === FASTIFY_PLUGIN) {
    return addsHooks(symbol) ? [{ ...registered, ...inPlace, path: EVERYWHERE }] : []
  }
  const middleware = own.entries.filter(
    ({ name }) => name === null || mounts.routerNamed(symbol, name) === null,
  )
  if (isRegistration(symbol)) {
    const path = pathOf(symbol)
    if (own.entries.length === 0) return [{ ...registered, ...inPlace, path }]
    return middleware.map(({ written }) => ({ ...registered, ...named(written), path }))
  }
  const places = new Map<string, number>()
  const chainsUse = symbol.calls.some(({ target }) => target.endsWith(".use"))
  return middleware.flatMap((entry) => {
    const { heading, key, name, written } = entry
    if (heading === null && name !== null) {
      return chainsUse ? [{ ...registered, ...named(name), said: written, path: null }] : []
    }
    if (heading?.kind !== "use") return []
    const path = heading.path === null ? null : readUsePath(heading.path, pathsOf(symbol))
    if (name !== null) return [{ ...registered, ...named(name), said: written, path }]
    const nth = (places.get(String(key)) ?? 0) + 1
    places.set(String(key), nth)
    const place = `${key} ${nth}`
    const identity = `in ${symbol.name}: ${place}`
    return [{ ...registered, identity, name, said: written, path, place }]
  })
}

function named(name: string): Pick<Registration, "identity" | "name" | "said" | "place"> {
  return { ...guardNamed(name), said: name, place: name }
}

export function guardNamed(name: string): Guard {
  return { identity: `name ${name}`, name }
}

/** Whether the Symbol is itself what registers middleware ahead of routes other Symbols hold. */
function isRegistration({ extKind, derivedBy }: IRSymbol): boolean {
  if (extKind === null) return false
  if (extKind === FASTIFY_HOOK) return derivedBy.some((entry) => FASTIFY_HOOKS_AHEAD.has(entry))
  return REGISTRATION_EXT_KINDS.has(extKind) || MIDDLEWARE_EXT_KIND.test(extKind)
}

function pathOf(symbol: IRSymbol): UsePath | null {
  if (symbol.extKind === FASTIFY_HOOK) return EVERYWHERE
  const written = symbol.derivedBy.find((entry) => entry.startsWith(PATH_LITERAL))
  if (written !== undefined) return readUsePath(written.slice(PATH_LITERAL.length), pathsOf(symbol))
  // A mount is told from other middleware by the path it is handed, which this one computes.
  return symbol.extKind === "framework:express:mount" ? null : EVERYWHERE
}

function pathsOf(symbol: IRSymbol): { exact: boolean } {
  return { exact: isExactUse(symbol) }
}

/** The plugins a `register` loads for the hooks they add, having no route of their own. */
function pluginsHooking(symbol: IRSymbol, mounts: Mounts): readonly IRSymbol[] {
  return symbol.calls.flatMap(({ target }) => {
    const plugin = mounts.routerNamed(symbol, target)
    return plugin?.extKind === FASTIFY_PLUGIN && addsHooks(plugin) ? [plugin] : []
  })
}

/** Its call says no hook's name, so one that runs after the handler counts as one ahead of it. */
function addsHooks({ calls, routes = [] }: IRSymbol): boolean {
  return routes.length === 0 && calls.some(({ target }) => target.endsWith(".addHook"))
}
