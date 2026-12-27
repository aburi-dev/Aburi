import { requestClauses } from "@aburi/plugin-registry/clauses"
import { spelledArgument, spelledText, UNSPELLED } from "@aburi/plugin-registry/plugin-input"
import {
  instanceBase,
  type RequestOption,
  requestOption,
  statedOption,
  underBase,
} from "@aburi/plugin-registry/requests"
import type { CallArguments, CallCandidate } from "@aburi/types"
import type { FetchFunction } from "./clients"
import type { OfetchInstance } from "./ofetch"

/**
 * What the source says of a request: its method and URL, `*` where the source leaves either open,
 * and what its options name beside them. The URL is whole, as the matcher reads it; evidence cuts it.
 */
export interface DescribedRequest {
  readonly method: string
  readonly url: string
  readonly clauses: readonly string[]
}

/** The methods the Fetch API upper-cases; it sends any other as written, `patch` included. */
const NORMALIZED_METHODS: ReadonlySet<string> = new Set([
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "POST",
  "PUT",
])

type RequestCall = CallArguments & Pick<CallCandidate, "outlineArgs" | "returnedTextArgs">

/** `instance` is the one the request goes through, where it goes through one. */
export function describeRequest(
  fetchFunction: FetchFunction,
  call: RequestCall,
  instance?: OfetchInstance,
): DescribedRequest {
  switch (fetchFunction) {
    case "fetch":
      return describeFetch(call)
    case "request":
      return describeUndiciRequest(call)
    case "ofetch":
      return describeOfetch(call, spelledArgument(call, 0, WHOLE), instance)
    case "useFetch":
      return describeUseFetch(call)
  }
}

function describeFetch(call: RequestCall): DescribedRequest {
  const url = spelledArgument(call, 0, WHOLE)
  const method = methodOf(call, unstatedMethod(url))
  return {
    method: NORMALIZED_METHODS.has(method.toUpperCase()) ? method.toUpperCase() : method,
    url: url ?? UNSPELLED,
    clauses: requestClauses(call, 1),
  }
}

// A first argument that is not text may be a `Request`, which carries a method of its own.
function unstatedMethod(url: string | null): string {
  return url === null ? UNSPELLED : "GET"
}

function methodOf(call: RequestCall, unstated: string): string {
  return statedOption(requestOption(call, 1, "method"), unstated) || UNSPELLED
}

// ofetch sends any method upper-cased, and reads an empty one as none.
function describeOfetch(
  call: RequestCall,
  url: string | null,
  instance?: OfetchInstance,
  unstated: string = unstatedMethod(url),
): DescribedRequest {
  const byDefault = instanceMethod(instance?.options, unstated)
  const method = statedOption(requestOption(call, 1, "method"), byDefault) || unstated
  const base = instance === undefined ? "absent" : instanceBase(instance.options, "baseURL")
  const bases = [requestOption(call, 1, "baseURL"), base]
  return {
    method: method.toUpperCase(),
    url: url === null ? UNSPELLED : underOfetchBase(url, bases),
    clauses: requestClauses(call, 1),
  }
}

// An instance is made for its base and its headers, so one whose options go unsaid leaves the method
// what a call of `ofetch` itself sends.
function instanceMethod(options: CallArguments | undefined, unstated: string): string {
  const method = options === undefined ? "unread" : requestOption(options, 0, "method")
  return method === "unread" ? unstated : statedOption(method, unstated) || unstated
}

// ofetch leaves a URL already under the base as it is, and takes a base of `/` for none.
function underOfetchBase(url: string, bases: readonly RequestOption[]): string {
  const base = bases.find((each) => typeof each === "object")?.text?.replace(/\/$/, "")
  if (base === "") return url
  const under =
    base !== undefined && url.startsWith(base) && /^[/?]|^$/.test(url.slice(base.length))
  return under ? url : underBase(url, ...bases)
}

// `useFetch` is handed no `Request` of its own, and may be handed a function giving back the URL.
function describeUseFetch(call: RequestCall): DescribedRequest {
  const given = call.returnedTextArgs?.[0] ?? null
  const url = given === null ? spelledArgument(call, 0, WHOLE) : spelledText(given, WHOLE)
  return describeOfetch(call, url, undefined, "GET")
}

// undici reads a lone object as the options, and sends `PUT` for an unstated method with a body.
function describeUndiciRequest(call: RequestCall): DescribedRequest {
  const written = spelledArgument(call, 0, WHOLE)
  const lone = call.argumentCount < 2
  const at = lone ? 0 : 1
  const urlAlone = lone && (call.outlineArgs?.[0] ?? null) === null
  const clauses = urlAlone ? [] : requestClauses(call, at)
  const method = requestOption(call, at, "method")
  const unstated = requestOption(call, at, "body") === "absent" ? "GET" : "PUT"
  return {
    method: statedOption(method, unstated) || UNSPELLED,
    url: undiciUrl(call, written, lone),
    clauses,
  }
}

const WHOLE = { whole: true } as const

function undiciUrl(call: RequestCall, written: string | null, lone: boolean): string {
  if (written !== null) {
    const path = lone ? "absent" : requestOption(call, 1, "path")
    return typeof path === "object" ? UNSPELLED : written
  }
  const origin = requestOption(call, 0, "origin")
  const path = requestOption(call, 0, "path")
  if (!lone || typeof origin === "string" || typeof path === "string") return UNSPELLED
  if (origin.text === null || path.text === null) return UNSPELLED
  return `${origin.text}${path.text.startsWith("/") ? "" : "/"}${path.text}`
}
