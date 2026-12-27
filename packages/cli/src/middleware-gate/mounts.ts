import { posix } from "node:path"
import type { Symbol as IRSymbol, SymbolId } from "@aburi/types"
import { entriesOf } from "./entries"
import { isRoutedByReference } from "./routed-by-reference"

/** An app, a router, or the function handed one, by what its registrations are written on. */
export type HostKey = string

/** Which hosts' registrations a request meets on its way to a route, as the mounts say. */
export interface Mounts {
  hostOf(symbol: IRSymbol): HostKey
  /** What `written`, as a registration of `symbol` names it, routes to; null for middleware. */
  routerNamed(symbol: IRSymbol, written: string): IRSymbol | null
  /** Whether the scan read nothing of what `written` names: a package's, or a computed value. */
  isUnread(symbol: IRSymbol, written: string): boolean
  /** The functions `symbol` registers by reference, which hold the routes it registers. */
  handlersOf(symbol: IRSymbol): readonly IRSymbol[]
  /** The Symbols whose routes are registered on the host, or on what is mounted on it. */
  servedThrough(host: HostKey): ReadonlySet<IRSymbol>
  /** Whether the host stands for the whole app, as far as its files say. */
  isApp(host: HostKey): boolean
  /** Whether its paths begin at a mount rather than at the server's root. */
  isMounted(host: HostKey): boolean
  /** Whether it is a router no mount the scan read leads to. */
  isStray(host: HostKey): boolean
}

/** What a Python function is decorated with, or its module calls: `framework:flask:route:bp.get`. */
const REGISTERED_ON = /^framework:[^:]+:[\w-]+:(.+)\.(?!before_app_request$)\w+$/
/** The routers whose paths begin where an app includes them, which no call of the app names. */
const INCLUDED_EXT_KINDS: ReadonlySet<string> = new Set([
  "framework:fastapi:router",
  "framework:flask:blueprint",
  "framework:koa:router",
])
const ROUTER_EXT_KINDS: ReadonlySet<string> = new Set([
  "framework:express:router",
  "framework:express:registrar",
  "framework:hono:app",
  "framework:fastify:plugin",
  "framework:gin:registrar",
  "framework:axum:registrar",
])
/** Gin hands a function a group, whose paths begin at the group's. */
const ON_A_GROUP = "framework:gin:registrar"
/** An axum function that makes the router it gives, and not one that adds to what it is handed. */
const MAKES_ITS_ROUTER = "framework:axum:registrar:Router::new"
/** An Express function that makes its router, or is handed one, by what the plugin read of it. */
const ON_A_ROUTER = /^framework:express:registrar:(?:Router|registers-on-own)$/
const APP_OF_EXPRESS = "framework:express:app"
const APP_ON_BASE_PATH = "framework:hono:base-path:"
const LOADED = /^(?:require|import)\(["']([^"']*)["']\)/
const CALLEE = /^[\w$.]+/

export function readMounts(symbols: readonly IRSymbol[]): Mounts {
  const byId = new Map(symbols.map((symbol) => [symbol.id, symbol]))
  const members = groupedBy(symbols, (symbol) => [...new Set([hostOf(symbol), ownHostOf(symbol)])])
  const byFile = groupedBy(symbols, ({ source }) => [source.file])

  const isRouter = (symbol: IRSymbol) =>
    (symbol.extKind !== null && ROUTER_EXT_KINDS.has(symbol.extKind)) ||
    (symbol.kind !== "call" && (members.get(ownHostOf(symbol)) ?? []).some(servesRoutes))

  function resolvedRouter(id: SymbolId | null): IRSymbol | null {
    const symbol = id === null ? undefined : byId.get(id)
    return symbol !== undefined && isRouter(symbol) ? symbol : null
  }

  function loadedRouter(from: IRSymbol, specifier: string): IRSymbol | null {
    if (!specifier.startsWith(".")) return null
    const target = posix.join(posix.dirname(from.source.file), specifier)
    const file = [...byFile.keys()].find(
      (path) => path === target || withoutExtension(path).replace(/\/index$/, "") === target,
    )
    return (file === undefined ? undefined : byFile.get(file)?.find(isRouter)) ?? null
  }

  function routerNamed(symbol: IRSymbol, written: string): IRSymbol | null {
    const [, specifier] = LOADED.exec(written) ?? []
    if (specifier !== undefined) return loadedRouter(symbol, specifier)
    return resolvedRouter(calledBy(symbol, written))
  }

  const mounted = new Map<HostKey, Set<HostKey>>()
  const mountedOn = new Map<HostKey, Set<HostKey>>()
  const mount = (on: HostKey, router: IRSymbol) => {
    const host = ownHostOf(router)
    if (host === on) return
    addTo(mounted, on, host)
    addTo(mountedOn, host, on)
  }
  for (const symbol of symbols) {
    if (isRegistrar(symbol)) {
      const host = hostOf(symbol)
      for (const { resolved } of symbol.calls) {
        const router = resolvedRouter(resolved)
        if (router !== null) mount(host, router)
      }
      for (const { name } of entriesOf(symbol)) {
        const router = name !== null && LOADED.test(name) ? routerNamed(symbol, name) : null
        if (router !== null) mount(host, router)
      }
      continue
    }
    // `registerRoutes(app)` names the app only as an argument, so it is taken for each in the file.
    const handed = symbol.calls.flatMap(({ resolved }) => {
      const router = resolvedRouter(resolved)
      return router !== null && isHandedApp(router) ? [router] : []
    })
    if (handed.length === 0) continue
    const apps = (byFile.get(symbol.source.file) ?? []).filter(
      (other) => (other.kind === "call" && isRegistrar(other)) || isExpressApp(other),
    )
    for (const host of new Set(apps.map(hostOf))) {
      if (!isDeclaredRouter(host)) for (const router of handed) mount(host, router)
    }
  }

  function isDeclaredRouter(host: HostKey): boolean {
    return (members.get(host) ?? []).some(
      (symbol) =>
        symbol.extKind === "framework:express:router" ||
        (symbol.extKind !== null && INCLUDED_EXT_KINDS.has(symbol.extKind)) ||
        // Fastify keeps what a plugin adds beside its own routes to those routes.
        (symbol.extKind === "framework:fastify:plugin" && servesRoutes(symbol)) ||
        symbol.derivedBy.some((entry) => ON_A_ROUTER.test(entry)),
    )
  }

  const standsForItsApp = (host: HostKey) => (members.get(host) ?? []).some(isHandedApp)

  /** The hosts whose requests reach what is registered on `host`, itself among them. */
  function reachedFrom(host: HostKey, reached: Set<HostKey> = new Set()): Set<HostKey> {
    if (reached.has(host)) return reached
    reached.add(host)
    for (const router of mounted.get(host) ?? []) reachedFrom(router, reached)
    // What a function registers on the app it is handed runs for the app's other routes as well.
    if (standsForItsApp(host)) {
      for (const app of mountedOn.get(host) ?? []) reachedFrom(app, reached)
    }
    return reached
  }

  function isApp(host: HostKey, asked: Set<HostKey> = new Set()): boolean {
    if (asked.has(host) || isDeclaredRouter(host)) return false
    asked.add(host)
    const on = [...(mountedOn.get(host) ?? [])]
    if (on.length === 0) return true
    return standsForItsApp(host) && on.some((app) => isApp(app, asked))
  }

  const served = new Map<HostKey, ReadonlySet<IRSymbol>>()
  return {
    hostOf,
    routerNamed,
    isUnread(symbol, written) {
      const [, specifier] = LOADED.exec(written) ?? []
      if (specifier !== undefined) return !specifier.startsWith(".")
      return calledBy(symbol, written) === null
    },
    handlersOf: ({ calls }) => [
      ...new Set(
        calls.flatMap(({ resolved }) => {
          const handler = resolved === null ? undefined : byId.get(resolved)
          return handler !== undefined && servesRoutes(handler) ? [handler] : []
        }),
      ),
    ],
    servedThrough: (host) => {
      let known = served.get(host)
      if (known === undefined) {
        known = new Set(
          [...reachedFrom(host)].flatMap((each) => (members.get(each) ?? []).filter(servesRoutes)),
        )
        served.set(host, known)
      }
      return known
    },
    isApp: (host) => isApp(host),
    isMounted: (host) =>
      !isApp(host) ||
      (members.get(host) ?? []).some(
        ({ extKind, derivedBy }) =>
          extKind === ON_A_GROUP || derivedBy.some((entry) => entry.startsWith(APP_ON_BASE_PATH)),
      ),
    isStray: (host) => !mountedOn.has(host) && (isDeclaredRouter(host) || standsForItsApp(host)),
  }
}

function hostOf(symbol: IRSymbol): HostKey {
  const on = registeredOn(symbol)
  return on === null ? ownHostOf(symbol) : `${symbol.source.file}#${on}`
}

/** A statement is named by what it is written on: `app__get__$users__d0`. */
function ownHostOf({ kind, name, source }: IRSymbol): HostKey {
  const on = kind === "call" ? (name.split("__")[0] ?? name) : name
  return `${source.file}#${on}`
}

/** The one app or router a decorated function, or a module's own statements, are registered on. */
function registeredOn(symbol: IRSymbol): string | null {
  const { kind, extKind, derivedBy } = symbol
  // A function that registers on what it is handed names it as it likes.
  const isHanded = kind !== "module" && extKind?.endsWith(":registrar") === true
  if (!isRoutedByReference(symbol) || kind === "class" || isHanded) return null
  const [on, ...others] = new Set(
    derivedBy.flatMap((entry) => REGISTERED_ON.exec(entry)?.[1] ?? []),
  )
  return on === undefined || others.length > 0 ? null : on
}

/** The Symbol of the workspace a name leads to, which the Symbol naming it calls. */
function calledBy({ calls }: IRSymbol, written: string): SymbolId | null {
  const callee = CALLEE.exec(written)?.[0]
  return calls.find(({ target }) => target === callee)?.resolved ?? null
}

export function servesRoutes({ routes = [] }: IRSymbol): boolean {
  return routes.length > 0
}

function isRegistrar({ extKind }: IRSymbol): boolean {
  return extKind?.startsWith("framework:") === true
}

function isExpressApp({ derivedBy }: IRSymbol): boolean {
  return derivedBy.some((entry) => entry.startsWith(APP_OF_EXPRESS))
}

/** Whether it registers on an app it is handed: a Fastify plugin's own routes make it a scope. */
function isHandedApp(symbol: IRSymbol): boolean {
  if (symbol.extKind === "framework:fastify:plugin") return !servesRoutes(symbol)
  if (symbol.extKind === ON_A_GROUP) return true
  if (symbol.extKind === "framework:axum:registrar") {
    return !symbol.derivedBy.includes(MAKES_ITS_ROUTER)
  }
  return (
    symbol.extKind === "framework:express:registrar" &&
    !symbol.derivedBy.some((entry) => ON_A_ROUTER.test(entry))
  )
}

function withoutExtension(path: string): string {
  return path.replace(/\.[^./]+$/, "")
}

function groupedBy<K>(symbols: readonly IRSymbol[], keysOf: (symbol: IRSymbol) => readonly K[]) {
  const groups = new Map<K, IRSymbol[]>()
  for (const symbol of symbols) {
    for (const key of keysOf(symbol)) {
      const group = groups.get(key)
      if (group === undefined) groups.set(key, [symbol])
      else group.push(symbol)
    }
  }
  return groups
}

function addTo<K, V>(table: Map<K, Set<V>>, key: K, value: V): void {
  const values = table.get(key)
  if (values === undefined) table.set(key, new Set([value]))
  else values.add(value)
}
