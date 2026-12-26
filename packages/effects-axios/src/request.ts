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

/** `instanceBase` is the `baseURL` of the instance the request goes through. */
export function describeRequest(
  shape: RequestShape,
  call: CallArguments,
  instanceBase: RequestOption,
): DescribedRequest {
  const url = urlOf(shape, call)
  // axios reads an empty method as none, and sends any other upper-cased in full.
  const method = statedOption(requestOption(call, shape.config, "method"), "") || DEFAULT_METHOD
  const ownBase = requestOption(call, shape.config, "baseURL")
  return {
    method: shape.method ?? method.toUpperCase(),
    url: url === null ? UNSPELLED : underBase(url, ownBase, instanceBase),
  }
}

function urlOf(shape: RequestShape, call: CallArguments): string | null {
  if (shape.url !== null) return spelledArgument(call, shape.url, { whole: true })
  const url = requestOption(call, shape.config, "url")
  return typeof url === "object" ? url.text : null
}
