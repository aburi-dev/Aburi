import { spelledArgument, UNSPELLED } from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate } from "@aburi/types"
import type { FetchFunction } from "./clients"

/** What the source says of a request: its method and URL, `*` for either where it does not. */
export interface DescribedRequest {
  readonly method: string
  readonly url: string
}

export function describeRequest(
  fetchFunction: FetchFunction,
  call: Pick<CallCandidate, "argumentCount" | "literalArgs" | "templateArgs" | "objectArgs">,
): DescribedRequest {
  const url = spelledArgument(call, 0)
  return { method: methodOf(fetchFunction, call, url !== null), url: url ?? UNSPELLED }
}

function methodOf(
  fetchFunction: FetchFunction,
  call: Pick<CallCandidate, "argumentCount" | "objectArgs">,
  urlIsText: boolean,
): string {
  // A `Request` passed in place of a URL carries its own method, which an init without one keeps.
  const unstated = fetchFunction === "request" || urlIsText ? "GET" : UNSPELLED
  if (call.argumentCount < 2) return unstated
  const init = call.objectArgs?.[1] ?? null
  if (init === null) return UNSPELLED
  if (!Object.hasOwn(init, "method")) return unstated
  const method = init.method ?? null
  return method === null ? UNSPELLED : method.toUpperCase()
}
