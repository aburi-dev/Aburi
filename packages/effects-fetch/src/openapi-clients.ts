import { requestClauses } from "@aburi/plugin-registry/clauses"
import {
  matchesModuleOrSubpath,
  type PackagePath,
  spelledArgument,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import {
  instanceBase,
  joinedUrl,
  type RequestOption,
  requestOption,
  statedOption,
  underBase,
} from "@aburi/plugin-registry/requests"
import { type CallArguments, COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import { OAZAPFTS_MODULES, OPENAPI_FETCH_MODULE } from "./clients"
import { type MadeClient, madeClientOf, type SourceCall, typedClientOf } from "./made-client"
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

/** Whether a client is indexed by path, by the export that makes it and by the type it is of. */
const OPENAPI_FETCH_FACTORIES: ReadonlyMap<string, boolean> = new Map([
  ["default", false],
  ["createPathBasedClient", true],
])
const OPENAPI_FETCH_CLIENTS: ReadonlyMap<string, boolean> = new Map([
  ["Client", false],
  ["PathBasedClient", true],
])

function openapiFetchClientOf(source: SourceCall): OpenapiFetchClient | null {
  const typed = typedClientOf(source)
  const typedByPath = byPathOf(typed?.type, OPENAPI_FETCH_CLIENTS)
  if (typed !== null && typedByPath !== undefined) {
    return { byPath: typedByPath, base: { text: null }, members: typed.members }
  }
  const made = madeClientOf(source)
  const byPath = byPathOf(made?.maker, OPENAPI_FETCH_FACTORIES)
  if (made === null || byPath === undefined) return null
  return { byPath, base: instanceBase(made.args, "baseUrl"), members: made.members }
}

function byPathOf(
  exported: PackagePath | null | undefined,
  known: ReadonlyMap<string, boolean>,
): boolean | undefined {
  return exported?.source === OPENAPI_FETCH_MODULE ? known.get(exported.path.join(".")) : undefined
}

function openapiFetchRequest(
  call: SourceCall["call"],
  method: string,
  path: string | null,
  init: number,
  base: RequestOption,
): ReadRequest {
  const url = path === null ? null : withoutParameters(path)
  return {
    method,
    url: url === null ? UNSPELLED : underBase(url, requestOption(call, init, "baseUrl"), base),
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
