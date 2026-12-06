import { UNSPELLED } from "@aburi/plugin-registry/plugin-input"

/**
 * Where a method reads its request from: the method it sends, or `null` where its config says;
 * the argument holding the URL, or `null` where its config's `url` does; the argument holding the
 * config; and how many arguments it takes.
 */
export interface RequestShape {
  readonly method: string | null
  readonly url: number | null
  readonly config: number
  readonly maxArguments: number
}

const bodiless = (method: string): RequestShape => ({ method, url: 0, config: 1, maxArguments: 2 })
const withBody = (method: string): RequestShape => ({ method, url: 0, config: 2, maxArguments: 3 })

/** An instance's request methods, and `HttpService`'s, which take the same arguments. */
export const REQUEST_METHODS: ReadonlyMap<string, RequestShape> = new Map([
  ["request", { method: null, url: null, config: 0, maxArguments: 1 }],
  ["get", bodiless("GET")],
  ["delete", bodiless("DELETE")],
  ["head", bodiless("HEAD")],
  ["options", bodiless("OPTIONS")],
  ["post", withBody("POST")],
  ["put", withBody("PUT")],
  ["patch", withBody("PATCH")],
  ["postForm", withBody("POST")],
  ["putForm", withBody("PUT")],
  ["patchForm", withBody("PATCH")],
])

/**
 * `axios(url, config)` and `axios(config)`, told apart by what the first argument is: a URL the
 * source spells, an object literal, or neither, which may be a config naming any method.
 */
export function callShape(first: "url" | "config" | "unread"): RequestShape {
  if (first === "url") return { method: null, url: 0, config: 1, maxArguments: 2 }
  return { method: first === "config" ? null : UNSPELLED, url: null, config: 0, maxArguments: 2 }
}
