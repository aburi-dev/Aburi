/**
 * `fetch` may take a `Request` as its first argument, which carries a method of its own; undici's
 * `request` takes a URL and options, or the options alone; `ofetch`, Nuxt's `$fetch`, takes what
 * `fetch` does and a `baseURL`; and Nuxt's `useFetch` takes `ofetch`'s options and a URL a function
 * may give back.
 */
export type FetchFunction = "fetch" | "request" | "ofetch" | "useFetch"

/** The names a runtime's global object goes by, through which `fetch` is the global one. */
export const GLOBAL_OBJECT_NAMES: ReadonlySet<string> = new Set([
  "globalThis",
  "window",
  "self",
  "global",
])

export const OFETCH_MODULE = "ofetch"

/** Each package's request functions, by the name the package exports them under. */
export const FETCH_CLIENT_EXPORTS: ReadonlyMap<
  string,
  ReadonlyMap<string, FetchFunction>
> = new Map([
  [
    "undici",
    new Map<string, FetchFunction>([
      ["fetch", "fetch"],
      ["request", "request"],
    ]),
  ],
  ["node-fetch", new Map<string, FetchFunction>([["default", "fetch"]])],
  [
    "cross-fetch",
    new Map<string, FetchFunction>([
      ["default", "fetch"],
      ["fetch", "fetch"],
    ]),
  ],
  [
    OFETCH_MODULE,
    new Map<string, FetchFunction>([
      ["ofetch", "ofetch"],
      ["$fetch", "ofetch"],
      ["fetch", "fetch"],
    ]),
  ],
])

/** The module Hono's client is made by, a subpath of the server's own package. */
export const HONO_CLIENT_MODULE = "hono/client"

export const OPENAPI_FETCH_MODULE = "openapi-fetch"

/** The packages that hold, or held, the runtime a client `oazapfts` generates is made with. */
export const OAZAPFTS_MODULES: readonly string[] = ["@oazapfts/runtime", "oazapfts"]

export const GOT_MODULE = "got"
export const KY_MODULE = "ky"
export const KY_UNIVERSAL_MODULE = "ky-universal"

/** Every package whose requests the plugin reads, by the name a manifest depends on. */
export const FETCH_CLIENT_PACKAGES_LIST: readonly string[] = [
  ...FETCH_CLIENT_EXPORTS.keys(),
  "hono",
  OPENAPI_FETCH_MODULE,
  ...OAZAPFTS_MODULES,
  GOT_MODULE,
  KY_MODULE,
  KY_UNIVERSAL_MODULE,
]

/** What the members of `ofetch` that send a request send it as, the instance itself aside. */
export const OFETCH_MEMBERS: ReadonlyMap<string, FetchFunction> = new Map([
  ["raw", "ofetch"],
  ["native", "fetch"],
])

/** The member of `ofetch` that makes an instance with defaults of its own. */
export const OFETCH_FACTORY = "create"

/** The type of `ofetch` and of each instance it makes, and the modules that export one. */
export const OFETCH_TYPE = "$Fetch"
export const OFETCH_TYPE_MODULES: ReadonlySet<string> = new Set([
  OFETCH_MODULE,
  "nitropack",
  "nitropack/types",
])

/** The modules a Nuxt app imports by name what its build otherwise makes global. */
export const NUXT_MODULES: ReadonlySet<string> = new Set(["#imports", "#app", "nuxt/app"])

/** Nuxt's composables that send a request, and the one that gives back a `$fetch`. */
export const NUXT_FETCH_COMPOSABLES: ReadonlySet<string> = new Set(["useFetch", "useLazyFetch"])
export const NUXT_REQUEST_FETCH = "useRequestFetch"
