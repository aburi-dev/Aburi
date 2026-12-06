import type { CallCandidate } from "@aburi/types"
import type { FetchFunction } from "./clients"

/** What the source says of a request: its method and URL, `*` where the source leaves either open. */
export interface DescribedRequest {
  readonly method: string
  readonly url: string
}

const UNKNOWN = "*"

/**
 * A data URL can be megabytes long. Matches `RULE_TEXT_LIMIT` in core, which an effects plugin does
 * not depend on.
 */
const URL_MAX_CODE_POINTS = 120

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
  const url = spelledArgument(call, 0)
  // A first argument that is not text may be a `Request`, which carries a method of its own.
  const unstated = url === null ? UNKNOWN : "GET"
  const method = call.argumentCount < 2 ? unstated : stated(optionsAt(call, 1), unstated)
  return {
    method: NORMALIZED_METHODS.has(method.toUpperCase()) ? method.toUpperCase() : method,
    url: url ?? UNKNOWN,
  }
}

// undici reads a lone object as the options, and sends `PUT` for an unstated method with a body.
function describeUndiciRequest(call: RequestCall): DescribedRequest {
  const written = spelledArgument(call, 0)
  const options =
    call.argumentCount >= 2
      ? optionsAt(call, 1)
      : (optionsAt(call, 0) ?? (written === null ? null : NO_OPTIONS))
  if (options === null) return { method: UNKNOWN, url: written ?? UNKNOWN }
  const method = stated(options, Object.hasOwn(options, "body") ? "PUT" : "GET")
  return { method, url: urlWithOptions(written, options, call.argumentCount < 2) }
}

const NO_OPTIONS: Options = {}

function urlWithOptions(written: string | null, options: Options, lone: boolean): string {
  if (!lone) return Object.hasOwn(options, "path") ? UNKNOWN : (written ?? UNKNOWN)
  if (written !== null) return written
  const origin = options.origin ?? null
  const path = options.path ?? null
  if (origin === null || path === null) return UNKNOWN
  return cut(`${origin}${path.startsWith("/") ? "" : "/"}${path}`)
}

function optionsAt(call: RequestCall, index: number): Options | null {
  return call.objectArgs?.[index] ?? null
}

/** The method options state, `unstated` where they name none, `*` where it is not text. */
function stated(options: Options | null, unstated: string): string {
  if (options === null) return UNKNOWN
  if (!Object.hasOwn(options, "method")) return unstated
  const method = options.method ?? null
  return method === null || method.length === 0 ? UNKNOWN : method
}

/** A literal's value, or a template's text with each run of substitutions read as one `*`. */
function spelledArgument(call: RequestCall, index: number): string | null {
  const literal = call.literalArgs[index] ?? null
  if (literal !== null) return cut(literal)
  const pieces = call.templateArgs?.[index] ?? null
  return pieces === null ? null : cut(spelledTemplate(pieces))
}

function spelledTemplate([first = "", ...rest]: readonly string[]): string {
  let text = first
  let previous = first
  for (const piece of rest) {
    if (text.length === 0 || previous.length > 0) text += UNKNOWN
    text += piece
    previous = piece
  }
  return text
}

/** Whitespace collapsed and the text cut, as a rule's text is. */
function cut(text: string): string {
  const points = Array.from(text.replace(/\s+/gu, " "))
  return points.length > URL_MAX_CODE_POINTS
    ? `${points.slice(0, URL_MAX_CODE_POINTS).join("")}...`
    : points.join("")
}
