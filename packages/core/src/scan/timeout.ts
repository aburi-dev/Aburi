import type {
  AccessCandidate,
  AccessClassification,
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
} from "@aburi/types"
import { CoreError } from "../errors"

export const DEFAULT_CLASSIFY_TIMEOUT_MS = 50

/** The effect plugin's methods the scan asks of a call or an access, each timed and its failures absorbed. */
export const EFFECT_PLUGIN_CALL_METHODS = ["classify", "dropsCall", "classifyAccess"] as const

export type EffectPluginCallMethod = (typeof EFFECT_PLUGIN_CALL_METHODS)[number]

export const CLASSIFY_TIMEOUT_MIN_MS = 10
export const CLASSIFY_TIMEOUT_MAX_MS = 5000

export interface ClassifyTimeoutEvent {
  plugin: string
  symbolId: string
  target: string
  file: string
  line: number
  budgetMs: number
  elapsedMs: number
}

export interface ClassifyWithTimeoutOptions {
  timeoutMs?: number
  onTimeout?: (event: ClassifyTimeoutEvent) => void
}

export interface ClassifyWithTimeoutContext {
  symbolId: string
  file: string
}

export function classifyWithTimeout(
  plugin: EffectPlugin,
  call: CallCandidate,
  ctx: ClassifyContext,
  location: ClassifyWithTimeoutContext,
  options: ClassifyWithTimeoutOptions = {},
): EffectClassification | EffectDecline | null {
  return timed(
    plugin,
    "classify",
    "an EffectClassification, an EffectDecline or null",
    () => plugin.classify(call, ctx),
    call,
    location,
    options,
  )
}

/** What the plugin's `dropsCall` answered, unchecked; `false` for a plugin with none. */
export function dropsCallWithTimeout(
  plugin: EffectPlugin,
  call: CallCandidate,
  ctx: ClassifyContext,
  location: ClassifyWithTimeoutContext,
  options: ClassifyWithTimeoutOptions = {},
): unknown {
  if (plugin.dropsCall === undefined) return false
  return timed(
    plugin,
    "dropsCall",
    "a boolean",
    () => plugin.dropsCall?.(call, ctx),
    call,
    location,
    options,
  )
}

/** What the plugin's `classifyAccess` answered, unchecked; `null` for a plugin with none. */
export function classifyAccessWithTimeout(
  plugin: EffectPlugin,
  access: AccessCandidate,
  ctx: ClassifyContext,
  location: ClassifyWithTimeoutContext,
  options: ClassifyWithTimeoutOptions = {},
): AccessClassification | null {
  const { classifyAccess } = plugin
  if (classifyAccess === undefined) return null
  return timed(
    plugin,
    "classifyAccess",
    "an AccessClassification or null",
    () => classifyAccess.call(plugin, access, ctx),
    access,
    location,
    options,
  )
}

function timed<T>(
  plugin: EffectPlugin,
  method: EffectPluginCallMethod,
  answers: string,
  ask: () => T,
  call: Pick<CallCandidate, "target" | "line">,
  location: ClassifyWithTimeoutContext,
  options: ClassifyWithTimeoutOptions,
): T {
  const budget = clampTimeout(options.timeoutMs ?? DEFAULT_CLASSIFY_TIMEOUT_MS)
  const start = performance.now()
  const result = ask()
  const elapsed = performance.now() - start

  if (typeof result === "object" && result !== null && "then" in result) {
    // Settled here so a rejection of the abandoned Promise is not reported as unhandled.
    void (result as unknown as PromiseLike<unknown>).then(
      () => undefined,
      () => undefined,
    )
    throw new CoreError(
      `Effect plugin "${plugin.manifest.name}" returned a Promise from ${method}(), which breaks its sync contract: ${method}() must return ${answers}.`,
      { code: "scan-plugin-misconfigured", value: plugin.manifest.name },
    )
  }

  // An overrun keeps its answer: the work is already done, and dropping it would make the IR
  // depend on how busy the machine was rather than on the source.
  if (elapsed > budget) {
    options.onTimeout?.({
      plugin: plugin.manifest.name,
      symbolId: location.symbolId,
      target: call.target,
      file: location.file,
      line: call.line,
      budgetMs: budget,
      elapsedMs: elapsed,
    })
  }

  return result
}

function clampTimeout(ms: number): number {
  if (ms < CLASSIFY_TIMEOUT_MIN_MS) return CLASSIFY_TIMEOUT_MIN_MS
  if (ms > CLASSIFY_TIMEOUT_MAX_MS) return CLASSIFY_TIMEOUT_MAX_MS
  return ms
}

export const DEFAULT_PARSE_TIMEOUT_MS = 5000

export const PARSE_TIMEOUT_MIN_MS = 100

export interface ParseTimeoutEvent {
  file: string
  budgetMs: number
  elapsedMs: number
}

export interface ParseDeadline {
  readonly budgetMs: number
  elapsedMs(): number
  expired(): boolean
  /** Runs work the file's budget does not pay for: the clock stops for its length. */
  excluding<T>(work: () => Promise<T>): Promise<T>
}

export function startParseDeadline(timeoutMs?: number): ParseDeadline {
  const configured = timeoutMs ?? DEFAULT_PARSE_TIMEOUT_MS
  const budgetMs = Math.max(configured, PARSE_TIMEOUT_MIN_MS)
  let start = performance.now()
  return {
    budgetMs,
    elapsedMs: () => performance.now() - start,
    expired: () => performance.now() - start >= budgetMs,
    async excluding(work) {
      const paused = performance.now()
      try {
        return await work()
      } finally {
        start += performance.now() - paused
      }
    },
  }
}
