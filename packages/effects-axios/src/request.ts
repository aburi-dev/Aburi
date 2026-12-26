import { spelledArgument, UNSPELLED } from "@aburi/plugin-registry/plugin-input"
import {
  type RequestOption,
  requestOption,
  statedOption,
  underBase,
} from "@aburi/plugin-registry/requests"
import type { CallArguments } from "@aburi/types"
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

/** `defaults` is what the `create` that made the instance was handed, where the scan says. */
export function describeRequest(
  shape: RequestShape,
  call: CallArguments,
  defaults?: CallArguments,
): DescribedRequest {
  const url = urlOf(shape, call)
  // axios reads an empty method as none, and sends any other upper-cased in full.
  const method = statedOption(requestOption(call, shape.config, "method"), "") || DEFAULT_METHOD
  const bases: RequestOption[] = [requestOption(call, shape.config, "baseURL")]
  if (defaults !== undefined) bases.push(requestOption(defaults, 0, "baseURL"))
  return {
    method: shape.method ?? method.toUpperCase(),
    url: url === null ? UNSPELLED : underBase(url, ...bases),
  }
}

function urlOf(shape: RequestShape, call: CallArguments): string | null {
  if (shape.url !== null) return spelledArgument(call, shape.url, { whole: true })
  const url = requestOption(call, shape.config, "url")
  return typeof url === "object" ? url.text : null
}
