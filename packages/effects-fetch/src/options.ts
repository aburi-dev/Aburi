import { moduleSegments } from "@aburi/plugin-registry/plugin-input"
import type { Config } from "@aburi/types"
import { EFFECTS_FETCH_PLUGIN_NAME } from "./constants"

/** `pluginOptions["effects-fetch"]`. */
export interface FetchPluginOptions {
  /** Functions of the workspace that send a request, such as the one a generated client calls. */
  readonly requestFunctions?: readonly RequestFunctionOption[]
}

/**
 * Where a call of a workspace's request function spells its request. A position is an argument,
 * counted from 0 (`0`), or a member of the object it is handed there (`"1.url"`).
 */
export interface RequestFunctionOption {
  /** The function as a call spells it (`request`, `api.send`), or with `module`, as it exports it. */
  readonly function: string
  /**
   * The module that exports the function: one an import names by these last path segments, as
   * `"core/request"` does `"../core/request"`.
   */
  readonly module?: string
  readonly url: number | string
  /** A position, or the method every call sends. `GET` where it is left out. */
  readonly method?: number | string
  /** The URL the function sends a path under; left out, one the source does not say. */
  readonly baseUrl?: string
}

export class FetchOptionsError extends Error {
  constructor(message: string) {
    super(`pluginOptions["${EFFECTS_FETCH_PLUGIN_NAME}"]${message}`)
    this.name = "FetchOptionsError"
  }
}

/** Where a call spells a part of its request: an argument, or the `member` of one. */
export interface ArgumentPosition {
  readonly index: number
  readonly member: string | null
}

/** A `RequestFunctionOption` as the plugin reads calls by it. */
export interface RequestFunction {
  readonly name: string
  readonly module: readonly string[] | null
  readonly url: ArgumentPosition
  readonly method: ArgumentPosition | string
  readonly baseUrl: string | null
}

const readings = new WeakMap<Config, readonly RequestFunction[]>()

/** The request functions a config names, read once per config the scan hands the plugin. */
export function requestFunctionsOf(config: Config): readonly RequestFunction[] {
  let functions = readings.get(config)
  if (functions === undefined) {
    functions = readRequestFunctions(config)
    readings.set(config, functions)
  }
  return functions
}

export function readRequestFunctions(config: Config): readonly RequestFunction[] {
  const written: unknown = config.pluginOptions?.[EFFECTS_FETCH_PLUGIN_NAME]
  if (written === undefined) return []
  const { requestFunctions } = readObject(written, "", ["requestFunctions"])
  if (requestFunctions === undefined) return []
  if (!Array.isArray(requestFunctions)) {
    throw new FetchOptionsError(".requestFunctions must be a list")
  }
  return requestFunctions.map((entry, index) =>
    readRequestFunction(entry, `.requestFunctions[${index}]`),
  )
}

const FUNCTION_KEYS = ["function", "module", "url", "method", "baseUrl"] as const

function readRequestFunction(written: unknown, at: string): RequestFunction {
  const entry = readObject(written, at, FUNCTION_KEYS)
  const { function: name, module, baseUrl } = entry
  if (typeof name !== "string" || !FUNCTION_NAME.test(name)) {
    throw new FetchOptionsError(`${at}.function must name a function, such as "request"`)
  }
  if (module !== undefined && (typeof module !== "string" || moduleSegments(module).length === 0)) {
    throw new FetchOptionsError(`${at}.module must name a module by its path`)
  }
  if (baseUrl !== undefined && typeof baseUrl !== "string") {
    throw new FetchOptionsError(`${at}.baseUrl must be a string`)
  }
  const url = readPosition(entry.url)
  if (url === null) {
    throw new FetchOptionsError(`${at}.url must be an argument, such as 0 or "1.url"`)
  }
  const { method = DEFAULT_METHOD } = entry
  const sent =
    typeof method === "string" && METHOD_NAME.test(method) ? method : readPosition(method)
  if (sent === null) {
    throw new FetchOptionsError(
      `${at}.method must be an argument, such as 1 or "1.method", or a method, such as "POST"`,
    )
  }
  return {
    name,
    module: module === undefined ? null : moduleSegments(module),
    url,
    method: typeof sent === "string" ? sent.toUpperCase() : sent,
    baseUrl: baseUrl ?? null,
  }
}

const DEFAULT_METHOD = "GET"
const FUNCTION_NAME = /^[^\s.]+(?:\.[^\s.]+)*$/
const METHOD_NAME = /^[A-Za-z][A-Za-z-]*$/
const POSITION = /^(\d+)(?:\.(.+))?$/

function readPosition(written: unknown): ArgumentPosition | null {
  if (typeof written !== "string" && typeof written !== "number") return null
  const [, index, member = null] = POSITION.exec(String(written)) ?? []
  return index === undefined ? null : { index: Number(index), member }
}

function readObject<K extends string>(
  written: unknown,
  at: string,
  keys: readonly K[],
): Partial<Record<K, unknown>> {
  if (typeof written !== "object" || written === null || Array.isArray(written)) {
    throw new FetchOptionsError(`${at} must be an object`)
  }
  const known: readonly string[] = keys
  const unknown = Object.keys(written).find((key) => !known.includes(key))
  if (unknown !== undefined) {
    const names = keys.map((key) => `"${key}"`).join(", ")
    throw new FetchOptionsError(`${at} has an unknown key "${unknown}"; the keys are ${names}`)
  }
  return written
}
