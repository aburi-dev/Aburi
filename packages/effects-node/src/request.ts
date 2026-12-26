import { spelledArgument, UNSPELLED } from "@aburi/plugin-registry/plugin-input"
import { type RequestOption, requestOption, statedOption } from "@aburi/plugin-registry/requests"
import type { CallArguments } from "@aburi/types"

export interface DescribedRequest {
  readonly method: string
  /** Whole, as the matcher reads it; evidence cuts it. */
  readonly url: string
}

/** `http.request(url[, options][, callback])` and `http.request(options[, callback])`, and `get`. */
const REQUEST_FUNCTION = /^(https?)\.(get|request)$/

const DEFAULT_METHOD = "GET"

/** The request a function of `http` or `https` sends, `null` for any other of the platform's. */
export function requestSentBy(name: string, call: CallArguments): DescribedRequest | null {
  const [, scheme, sent] = REQUEST_FUNCTION.exec(name) ?? []
  if (scheme === undefined) return null
  const url = spelledArgument(call, 0, { whole: true })
  const named = url === null && isObject(call, 0) ? 0 : 1
  return {
    method: sent === "get" ? DEFAULT_METHOD : methodOf(call, named, url !== null),
    url: url ?? (named === 0 ? urlOfOptions(scheme, call) : UNSPELLED),
  }
}

function isObject(call: CallArguments, index: number): boolean {
  return (call.objectArgs?.[index] ?? call.openObjectArgs?.[index] ?? null) !== null
}

function methodOf(call: CallArguments, options: number, urlSpelled: boolean): string {
  // The one argument is a URL or options, and the source says which only by spelling it.
  if (options >= call.argumentCount) return urlSpelled ? DEFAULT_METHOD : UNSPELLED
  return statedOption(requestOption(call, options, "method"), DEFAULT_METHOD).toUpperCase()
}

function urlOfOptions(scheme: string, call: CallArguments): string {
  const option = (name: string): RequestOption => requestOption(call, 0, name)
  const hostname = option("hostname")
  const host = statedOption(hostname === "absent" ? option("host") : hostname, "localhost")
  const port = statedOption(option("port"), "")
  const path = statedOption(option("path"), "/")
  // A host the source does not spell is a base left to a substitution, as a URL's own is.
  const base = host === UNSPELLED ? UNSPELLED : `${scheme}://${host}${port && `:${port}`}`
  return `${base}${path.startsWith("/") ? path : `/${path}`}`
}
