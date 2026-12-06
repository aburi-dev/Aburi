import { capSpelling, spelledArgument, UNSPELLED } from "@aburi/plugin-registry/plugin-input"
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
  call: Pick<CallCandidate, "argumentCount" | "literalArgs" | "templateArgs" | "objectArgs">,
): DescribedRequest {
  const config = configOf(shape, call)
  return {
    method: shape.method ?? methodOf(config),
    url: (shape.url === null ? urlOf(config) : spelledArgument(call, shape.url)) ?? UNSPELLED,
  }
}

type Config = Readonly<Record<string, string | null>> | "absent" | "unread"

function configOf(
  shape: RequestShape,
  call: Pick<CallCandidate, "argumentCount" | "objectArgs">,
): Config {
  if (call.argumentCount <= shape.config) return "absent"
  return call.objectArgs?.[shape.config] ?? "unread"
}

function methodOf(config: Config): string {
  if (config === "absent") return DEFAULT_METHOD
  if (config === "unread") return UNSPELLED
  if (!Object.hasOwn(config, "method")) return DEFAULT_METHOD
  return config.method?.toUpperCase() ?? UNSPELLED
}

function urlOf(config: Config): string | null {
  if (typeof config !== "object") return null
  const url = config.url ?? null
  return url === null ? null : capSpelling(url)
}
