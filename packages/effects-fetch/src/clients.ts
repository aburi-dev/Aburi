/**
 * `fetch` may take a `Request` as its first argument, which carries a method of its own; undici's
 * `request` takes a URL and options, or the options alone.
 */
export type FetchFunction = "fetch" | "request"

/** The names a runtime's global object goes by, through which `fetch` is the global one. */
export const GLOBAL_OBJECT_NAMES: ReadonlySet<string> = new Set([
  "globalThis",
  "window",
  "self",
  "global",
])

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
])
