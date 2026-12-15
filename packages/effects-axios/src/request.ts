import { spelledArgument, spelledMember, UNSPELLED } from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate } from "@aburi/types"
import type { RequestShape } from "./methods"

/**
 * What the source says of a request: its method and URL, `*` for either where it does not. The URL
 * is whole, as the matcher reads it; evidence cuts it.
 */
export interface DescribedRequest {
  readonly method: string
  readonly url: string
}

/** axios sends a GET where the config names no method. */
const DEFAULT_METHOD = "GET"

type RequestCall = Pick<
  CallCandidate,
  "argumentCount" | "literalArgs" | "templateArgs" | "objectArgs" | "objectTemplateArgs"
>

const WHOLE = { whole: true } as const

export function describeRequest(shape: RequestShape, call: RequestCall): DescribedRequest {
  const url =
    shape.url === null
      ? spelledMember(call, shape.config, "url", WHOLE)
      : spelledArgument(call, shape.url, WHOLE)
  return {
    method: shape.method ?? methodOf(configOf(shape, call)),
    url: url === null ? UNSPELLED : withBaseUrl(url, shape, call),
  }
}

// axios's `isAbsoluteURL`: a scheme, or `//`, leads the URL.
const ABSOLUTE_URL = /^(?:[a-z][a-z\d+\-.]*:)?\/\//i

/**
 * The URL axios sends: a relative one joined to the `baseURL` the call's config writes, one slash
 * between them, as its `combineURLs` joins them; a base the source does not spell is unknown.
 */
function withBaseUrl(url: string, shape: RequestShape, call: RequestCall): string {
  const config = configOf(shape, call)
  if (typeof config === "string" || !Object.hasOwn(config, "baseURL") || ABSOLUTE_URL.test(url)) {
    return url
  }
  const base = spelledMember(call, shape.config, "baseURL", WHOLE) ?? UNSPELLED
  return `${base.replace(/\/+$/, "")}/${url.replace(/^\/+/, "")}`
}

type Config = Readonly<Record<string, string | null>> | "absent" | "unread"

function configOf(
  shape: RequestShape,
  call: Pick<CallCandidate, "argumentCount" | "objectArgs">,
): Config {
  if (call.argumentCount <= shape.config) return "absent"
  return call.objectArgs?.[shape.config] ?? "unread"
}

// axios reads an empty method as none, and sends any other upper-cased in full.
function methodOf(config: Config): string {
  if (config === "absent") return DEFAULT_METHOD
  if (config === "unread") return UNSPELLED
  const method = Object.hasOwn(config, "method") ? (config.method ?? null) : ""
  if (method === null) return UNSPELLED
  return method.length === 0 ? DEFAULT_METHOD : method.toUpperCase()
}
