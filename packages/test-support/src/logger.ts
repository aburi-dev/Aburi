import type { Logger } from "@aburi/types"

/** A `Logger` that discards everything. */
export const silentLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
}

export interface LoggedDebug {
  readonly message: string
  readonly meta: Record<string, unknown> | undefined
}

export interface RecordingLogger extends Logger {
  readonly debugs: LoggedDebug[]
  readonly infos: string[]
  readonly warnings: string[]
  readonly errors: string[]
}

/** A `Logger` that keeps every message in order: debug ones with their meta, the rest as text. */
export function recordingLogger(): RecordingLogger {
  const debugs: LoggedDebug[] = []
  const infos: string[] = []
  const warnings: string[] = []
  const errors: string[] = []
  return {
    debugs,
    infos,
    warnings,
    errors,
    debug: (message, meta) => {
      debugs.push({ message, meta })
    },
    info: (message) => {
      infos.push(message)
    },
    warn: (message) => {
      warnings.push(message)
    },
    error: (message) => {
      errors.push(message)
    },
  }
}

export interface TakenFromExtractionCache {
  readonly taken: number
  readonly files: number
  /** The cache's directory. */
  readonly at: string
}

/**
 * What each scan said it took from the extraction cache, read from the debug lines of `logged`: a
 * CLI's stderr, or one message a `Logger` was given.
 */
export function takenFromExtractionCache(logged: string): TakenFromExtractionCache[] {
  return [...logged.matchAll(TAKEN_FROM_EXTRACTION_CACHE)].map((said) => ({
    taken: Number(said[1]),
    files: Number(said[2]),
    at: said[3] ?? "",
  }))
}

const TAKEN_FROM_EXTRACTION_CACHE =
  /\bscan: (\d+) of (\d+) files came from the extraction cache at (.+)$/gm
