import { spelledArgument, spelledMember, UNSPELLED } from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate } from "@aburi/types"
import type { RequestShape } from "./methods"

/** What the source says of a request: its method and URL, `*` for either where it does not. */
export interface DescribedRequest {
  readonly method: string
  readonly url: string
}

/** axios sends a GET where the config names no method. */
const DEFAULT_METHOD = "GET"

export function describeRequest(
  shape: RequestShape,
  call: Pick<
    CallCandidate,
    "argumentCount" | "literalArgs" | "templateArgs" | "objectArgs" | "objectTemplateArgs"
  >,
): DescribedRequest {
  const url =
    shape.url === null ? spelledMember(call, shape.config, "url") : spelledArgument(call, shape.url)
  return { method: shape.method ?? methodOf(configOf(shape, call)), url: url ?? UNSPELLED }
}

type Config = Readonly<Record<string, string | null>> | "absent" | "unread"

function configOf(
  shape: RequestShape,
  call: Pick<CallCandidate, "argumentCount" | "objectArgs">,
): Config {
  if (call.argumentCount <= shape.config) return "absent"
  return call.objectArgs?.[shape.config] ?? "unread"
}

// axios reads an empty method as none, and sends any other upper-cased in full.
function methodOf(config: Config): string {
  if (config === "absent") return DEFAULT_METHOD
  if (config === "unread") return UNSPELLED
  const method = Object.hasOwn(config, "method") ? (config.method ?? null) : ""
  if (method === null) return UNSPELLED
  return method.length === 0 ? DEFAULT_METHOD : method.toUpperCase()
}
