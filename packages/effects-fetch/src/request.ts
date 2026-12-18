import { spelledArgument, UNSPELLED } from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate } from "@aburi/types"
import type { FetchFunction } from "./clients"

/**
 * What the source says of a request: its method and URL, `*` where the source leaves either open.
 * The URL is whole, as the matcher reads it; evidence cuts it.
 */
export interface DescribedRequest {
  readonly method: string
  readonly url: string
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

type RequestCall = Pick<
  CallCandidate,
  "argumentCount" | "literalArgs" | "templateArgs" | "objectArgs"
>

type Options = Readonly<Record<string, string | null>>

export function describeRequest(fetchFunction: FetchFunction, call: RequestCall): DescribedRequest {
  return fetchFunction === "fetch" ? describeFetch(call) : describeUndiciRequest(call)
}

function describeFetch(call: RequestCall): DescribedRequest {
  const url = spelledArgument(call, 0, WHOLE)
  // A first argument that is not text may be a `Request`, which carries a method of its own.
  const unstated = url === null ? UNSPELLED : "GET"
  const method = call.argumentCount < 2 ? unstated : stated(optionsAt(call, 1), unstated)
  return {
    method: NORMALIZED_METHODS.has(method.toUpperCase()) ? method.toUpperCase() : method,
    url: url ?? UNSPELLED,
  }
}

// undici reads a lone object as the options, and sends `PUT` for an unstated method with a body.
function describeUndiciRequest(call: RequestCall): DescribedRequest {
  const written = spelledArgument(call, 0, WHOLE)
  const options =
    call.argumentCount >= 2
      ? optionsAt(call, 1)
      : (optionsAt(call, 0) ?? (written === null ? null : NO_OPTIONS))
  if (options === null) return { method: UNSPELLED, url: written ?? UNSPELLED }
  const method = stated(options, Object.hasOwn(options, "body") ? "PUT" : "GET")
  return { method, url: urlWithOptions(written, options, call.argumentCount < 2) }
}

const NO_OPTIONS: Options = {}
const WHOLE = { whole: true } as const

function urlWithOptions(written: string | null, options: Options, lone: boolean): string {
  if (!lone) return Object.hasOwn(options, "path") ? UNSPELLED : (written ?? UNSPELLED)
  if (written !== null) return written
  const origin = options.origin ?? null
  const path = options.path ?? null
  if (origin === null || path === null) return UNSPELLED
  return `${origin}${path.startsWith("/") ? "" : "/"}${path}`
}

function optionsAt(call: RequestCall, index: number): Options | null {
  return call.objectArgs?.[index] ?? null
}

/** The method options state, `unstated` where they name none, `*` where it is not text. */
function stated(options: Options | null, unstated: string): string {
  if (options === null) return UNSPELLED
  if (!Object.hasOwn(options, "method")) return unstated
  const method = options.method ?? null
  return method === null || method.length === 0 ? UNSPELLED : method
}
