import { requestClauses } from "@aburi/plugin-registry/clauses"
import {
  matchesModuleOrSubpath,
  packagePathOf,
  spelledArgument,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import {
  joinedUrl,
  type RequestOption,
  requestOption,
  statedOption,
  underBase,
} from "@aburi/plugin-registry/requests"
import { type CallArguments, COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import { OAZAPFTS_MODULES, OPENAPI_FETCH_MODULE } from "./clients"
import { type MadeClient, madeClientOf, type SourceCall } from "./made-client"
import type { ReadRequest } from "./read-request"

const WHOLE = { whole: true } as const

const HTTP_METHODS: ReadonlySet<string> = new Set([
  "CONNECT",
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "PATCH",
  "POST",
  "PUT",
  "TRACE",
])

/** A path as an OpenAPI document templates it, each parameter one the source leaves open. */
export function withoutParameters(path: string): string {
  return path.replace(/\{[^{}]*\}/g, UNSPELLED)
}

/** `client.GET("/users/{id}", init)` through a client `openapi-fetch` makes. */
export function readOpenapiFetchCall(source: SourceCall): ReadRequest | null {
  const { call } = source
  const client = openapiFetchClientOf(source)
  if (client === null) return null
  const { byPath, base, members } = client
  const method = members.at(-1) ?? ""
  if (byPath) {
    if (members.length !== 2 || !HTTP_METHODS.has(method)) return null
    if (members[0] !== COMPUTED_TARGET_SEGMENT) return null
    return openapiFetchRequest(call, method, call.computedKeys?.at(-1) ?? null, 0, base)
  }
  if (members.length !== 1) return null
  if (HTTP_METHODS.has(method)) {
    return openapiFetchRequest(call, method, spelledArgument(call, 0, WHOLE), 1, base)
  }
  if (method !== "request") return null
  const stated = spelledArgument(call, 0, WHOLE)?.toUpperCase() ?? UNSPELLED
  return openapiFetchRequest(call, stated, spelledArgument(call, 1, WHOLE), 2, base)
}

interface OpenapiFetchClient {
  /** Whether the client is indexed by path: `client["/users/{id}"].GET()`. */
  readonly byPath: boolean
  readonly base: RequestOption
  readonly members: readonly string[]
}

function openapiFetchClientOf(source: SourceCall): OpenapiFetchClient | null {
  const { call, segments, ctx, origin } = source
  const type = call.receiverType
  if (type !== undefined) {
    const declared = packagePathOf(ctx.file.imports, type, origin)
    if (declared?.source !== OPENAPI_FETCH_MODULE || declared.path.join(".") !== "Client") {
      return null
    }
    return { byPath: false, base: { text: null }, members: segments.slice(-1) }
  }
  const made = madeClientOf(source)
  if (made?.maker?.source !== OPENAPI_FETCH_MODULE) return null
  const factory = made.maker.path.join(".")
  if (factory !== "default" && factory !== "createPathBasedClient") return null
  return {
    byPath: factory !== "default",
    base: made.args === undefined ? { text: null } : requestOption(made.args, 0, "baseUrl"),
    members: made.members,
  }
}

function openapiFetchRequest(
  call: SourceCall["call"],
  method: string,
  path: string | null,
  init: number,
  base: RequestOption,
): ReadRequest {
  // What the client is made with may be spread from options that name a base.
  const made = base === "unread" ? { text: null } : base
  const url = path === null ? null : withoutParameters(path)
  return {
    method,
    url: url === null ? UNSPELLED : underBase(url, requestOption(call, init, "baseUrl"), made),
    clauses: requestClauses(call, init),
    confidence: "high",
  }
}

const isOazapftsModule = matchesModuleOrSubpath(...OAZAPFTS_MODULES)

const OAZAPFTS_REQUESTS: ReadonlySet<string> = new Set(["fetchBlob", "fetchJson", "fetchText"])

/** What a runtime wraps a request's options with, for the body they carry. */
const OAZAPFTS_BODIES: ReadonlySet<string> = new Set(["form", "json", "multipart"])

/** `oazapfts.fetchJson("/users", init)`, in a client `oazapfts` generates. */
export function readOazapftsCall(source: SourceCall): ReadRequest | null {
  const { call } = source
  const made = madeClientOf(source)
  if (made === null || !makesOazapfts(made)) return null
  const [member = "", ...rest] = made.members
  if (rest.length > 0 || !OAZAPFTS_REQUESTS.has(member)) return null
  const url = spelledArgument(call, 0, WHOLE)
  const wrapped = call.objectCallArgs?.[1] ?? null
  const wraps = wrapped !== null && OAZAPFTS_BODIES.has(wrapped.target.split(".").at(-1) ?? "")
  const options: readonly [CallArguments, number] = wraps ? [wrapped, 0] : [call, 1]
  const base = made.args === undefined ? "unread" : requestOption(made.args, 0, "baseUrl")
  return {
    // The generator writes the method of every operation but one that is a GET's.
    method: unread(requestOption(...options, "method")) ? "GET" : methodOf(options),
    url: url === null ? UNSPELLED : joinedUrl(typeof base === "object" ? base.text : null, url),
    clauses: wraps ? [] : requestClauses(call, 1),
    confidence: "high",
  }
}

function unread(option: RequestOption): boolean {
  return typeof option === "string"
}

function methodOf(options: readonly [CallArguments, number]): string {
  return statedOption(requestOption(...options, "method"), "GET").toUpperCase()
}

function makesOazapfts({ maker }: MadeClient): boolean {
  return maker !== null && isOazapftsModule(maker.source) && maker.path.at(-1) === "runtime"
}
