import type { CallCandidate } from "@aburi/types"
import type { FetchFunction } from "./clients"

/** What the source says of a request: its method and URL, `*` for either where it does not. */
export interface DescribedRequest {
  readonly method: string
  readonly url: string
}

export const UNKNOWN = "*"

/** A data URL can be megabytes long; a rule's text is cut at the same length. */
const URL_MAX_CODE_POINTS = 120

export function describeRequest(
  fetchFunction: FetchFunction,
  call: Pick<CallCandidate, "argumentCount" | "literalArgs" | "templateArgs" | "objectArgs">,
): DescribedRequest {
  const url = urlOf(call)
  return { method: methodOf(fetchFunction, call, url !== null), url: url ?? UNKNOWN }
}

function urlOf(call: Pick<CallCandidate, "literalArgs" | "templateArgs">): string | null {
  const literal = call.literalArgs[0] ?? null
  const pieces = call.templateArgs?.[0] ?? null
  const url = literal ?? pieces?.join(UNKNOWN) ?? null
  if (url === null) return null
  const points = Array.from(url)
  return points.length > URL_MAX_CODE_POINTS
    ? `${points.slice(0, URL_MAX_CODE_POINTS).join("")}...`
    : url
}

function methodOf(
  fetchFunction: FetchFunction,
  call: Pick<CallCandidate, "argumentCount" | "objectArgs">,
  urlIsText: boolean,
): string {
  // A `Request` passed in place of a URL carries its own method, which an init without one keeps.
  const unstated = fetchFunction === "request" || urlIsText ? "GET" : UNKNOWN
  if (call.argumentCount < 2) return unstated
  const init = call.objectArgs?.[1] ?? null
  if (init === null) return UNKNOWN
  if (!Object.hasOwn(init, "method")) return unstated
  const method = init.method ?? null
  return method === null ? UNKNOWN : method.toUpperCase()
}
