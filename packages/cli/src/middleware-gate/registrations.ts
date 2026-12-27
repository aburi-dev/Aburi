import type { Symbol as IRSymbol } from "@aburi/types"
import { entriesOf, type MiddlewareEntry } from "./entries"
import { type HostKey, type Mounts, servesRoutes } from "./mounts"
import { isExactUse, type OwnMiddleware } from "./own-middleware"
import { isRoutedByReference } from "./routed-by-reference"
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
  /** The one registration it is ahead of, where another Symbol answers it. */
  readonly endpoint: { readonly key: string; readonly method: string } | null
  /** What of its Symbol it is, for one whose function was edited where it stands. */
  readonly place: string
}

/** The extKinds of a Symbol that puts middleware ahead of other Symbols' routes. */
const MIDDLEWARE_EXT_KIND = /^framework:(?!(?:axum|gin|trpc):)[^:]+:(?:client-)?middleware$/
const REGISTRATION_EXT_KINDS: ReadonlySet<string> = new Set([
  // Express mounts a router and an imported middleware alike: `app.use("/admin", requireAdmin)`.
  "framework:express:mount",
  "framework:sveltekit:handle",
])
const FASTIFY_HOOK = "framework:fastify:hook"
const FASTIFY_PLUGIN = "framework:fastify:plugin"
const FASTIFY_REGISTER = "framework:fastify:register"
const FASTIFY_FACTORY = "framework:fastify:factory"
/** What registers on a Fastify instance for others: a statement, a plugin, or what makes one. */
const FASTIFY_SCOPES: ReadonlySet<string> = new Set([
  FASTIFY_REGISTER,
  FASTIFY_PLUGIN,
  FASTIFY_FACTORY,
])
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
  const registered = { symbol, host: mounts.hostOf(symbol), endpoint: null }
  const inPlace = {
    name: null,
    said: UNNAMED,
    identity: `written ${symbol.fingerprint.syntax}`,
    place: "",
  }
  if (symbol.extKind !== null && FASTIFY_SCOPES.has(symbol.extKind)) {
    const hooks = addsHooks(symbol) ? [{ ...registered, ...inPlace, path: EVERYWHERE }] : []
    const plugins = own.entries.flatMap((entry) =>
      isHookingPlugin(symbol, entry, mounts)
        ? [{ ...registered, ...named(entry.name), said: entry.written, path: EVERYWHERE }]
        : [],
    )
    return [...hooks, ...plugins]
  }
  const middleware = own.entries.filter(
    ({ name }) => name === null || mounts.routerNamed(symbol, name) === null,
  )
  if (isRegistration(symbol)) {
    const path = pathOf(symbol)
    if (own.entries.length === 0) {
      const itself = isRoutedByReference(symbol)
        ? { ...named(symbol.name), said: UNNAMED }
        : inPlace
      return [{ ...registered, ...itself, path }]
    }
    return middleware.map(({ heading, name, written }) =>
      heading?.kind === "use" && heading.path !== null && name !== null
        ? {
            ...registered,
            ...named(name),
            said: written,
            path: readUsePath(heading.path, pathsOf(symbol)),
          }
        : { ...registered, ...named(written), path },
    )
  }
  const places = new Map<string, number>()
  const chainsUse = symbol.calls.some(({ target }) => target.endsWith(".use"))
  return middleware.flatMap((entry): readonly Registration[] => {
    const { heading, key, name, written } = entry
    if (heading === null && name !== null) {
      return chainsUse ? [{ ...registered, ...named(name), said: written, path: null }] : []
    }
    if (heading?.kind === "route" && heading.path !== null && name !== null && key !== null) {
      if (!isRoutedByReference(symbol) || own.coveredBy(entry).length > 0) return []
      const endpoint = { key, method: heading.method }
      const path = readUsePath(heading.path, { exact: true })
      return [{ ...registered, ...named(name), said: written, path, endpoint }]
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

/**
 * Whether an entry loads a plugin for the hooks it adds, having no route of its own. One the scan
 * did not read, as a package's, may add some.
 */
function isHookingPlugin(
  symbol: IRSymbol,
  entry: MiddlewareEntry,
  mounts: Mounts,
  asked: ReadonlySet<IRSymbol> = new Set(),
): entry is MiddlewareEntry & { name: string } {
  if (entry.heading?.kind !== "register" || entry.name === null) return false
  const plugin = mounts.routerNamed(symbol, entry.name)
  if (plugin === null) return mounts.isUnread(symbol, entry.name)
  if (plugin.extKind !== FASTIFY_PLUGIN || servesRoutes(plugin) || asked.has(plugin)) return false
  return (
    addsHooks(plugin) ||
    entriesOf(plugin).some((own) =>
      isHookingPlugin(plugin, own, mounts, new Set([...asked, plugin])),
    )
  )
}

/** Its call says no hook's name, so one that runs after the handler counts as one ahead of it. */
function addsHooks(symbol: IRSymbol): boolean {
  return !servesRoutes(symbol) && symbol.calls.some(({ target }) => target.endsWith(".addHook"))
}
