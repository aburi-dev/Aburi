import type { HooksModule, RouteModule } from "./files"

export const SVELTEKIT_ROLES = [
  "endpoint",
  "page-load",
  "layout-load",
  "page-server-load",
  "layout-server-load",
  "actions",
  "action",
  "entries",
  "page-option",
  "handle",
  "handle-fetch",
  "handle-error",
  "init",
  "reroute",
  "transport",
] as const

export type SvelteKitRole = (typeof SVELTEKIT_ROLES)[number]

/** The request methods a `+server` module answers by export name; `fallback` answers the rest. */
export const ENDPOINT_EXPORTS: ReadonlySet<string> = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
  "HEAD",
  "QUERY",
  "fallback",
])

const LOADS: ReadonlyMap<RouteModule, SvelteKitRole> = new Map<RouteModule, SvelteKitRole>([
  ["page", "page-load"],
  ["layout", "layout-load"],
  ["page-server", "page-server-load"],
  ["layout-server", "layout-server-load"],
])

const VIEW_OPTIONS = ["prerender", "ssr", "csr", "trailingSlash", "config"]

/** The page options each route module may export. */
const PAGE_OPTIONS: ReadonlyMap<RouteModule, ReadonlySet<string>> = new Map([
  ["page", new Set(VIEW_OPTIONS)],
  ["page-server", new Set(VIEW_OPTIONS)],
  ["layout", new Set(VIEW_OPTIONS)],
  ["layout-server", new Set(VIEW_OPTIONS)],
  ["server", new Set(["prerender", "trailingSlash", "config"])],
])

/** Where `entries` names a dynamic route's pages to prerender. */
const ENTRIES_MODULES: ReadonlySet<RouteModule> = new Set<RouteModule>([
  "page",
  "page-server",
  "server",
])

const HOOKS: ReadonlyMap<HooksModule, ReadonlyMap<string, SvelteKitRole>> = new Map<
  HooksModule,
  ReadonlyMap<string, SvelteKitRole>
>([
  [
    "server-hooks",
    new Map<string, SvelteKitRole>([
      ["handle", "handle"],
      ["handleFetch", "handle-fetch"],
      ["handleError", "handle-error"],
      // SvelteKit 2's hook for a remote function's invalid argument; 3 hands it to handleError.
      ["handleValidationError", "handle-error"],
      ["init", "init"],
    ]),
  ],
  [
    "client-hooks",
    new Map<string, SvelteKitRole>([
      ["handleError", "handle-error"],
      ["init", "init"],
    ]),
  ],
  [
    "universal-hooks",
    new Map<string, SvelteKitRole>([
      ["reroute", "reroute"],
      ["transport", "transport"],
    ]),
  ],
])

/** What SvelteKit does with the export `name` of a route module. */
export function routeExportRole(module: RouteModule, name: string): SvelteKitRole | null {
  if (module === "server" && ENDPOINT_EXPORTS.has(name)) return "endpoint"
  if (name === "load") return LOADS.get(module) ?? null
  if (name === "actions") return module === "page-server" ? "actions" : null
  if (name === "entries") return ENTRIES_MODULES.has(module) ? "entries" : null
  return PAGE_OPTIONS.get(module)?.has(name) === true ? "page-option" : null
}

export function hooksExportRole(module: HooksModule, name: string): SvelteKitRole | null {
  return HOOKS.get(module)?.get(name) ?? null
}

/** The roles whose export is a value SvelteKit reads rather than a function it calls. */
export const VALUE_ROLES: ReadonlySet<SvelteKitRole> = new Set<SvelteKitRole>([
  "actions",
  "page-option",
  "transport",
])
