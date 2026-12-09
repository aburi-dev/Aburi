import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import { identifierWords, matchesModuleOrSubpath } from "@aburi/plugin-registry/plugin-input"

export const PINO_MODULE = "pino" as const
export const PINO_HTTP_MODULE = "pino-http" as const
export const NESTJS_PINO_MODULE = "nestjs-pino" as const

export const PINO_MODULES_LIST: readonly string[] = [
  PINO_MODULE,
  PINO_HTTP_MODULE,
  NESTJS_PINO_MODULE,
]

export type PinoRole = "pino" | "leveled" | "nestjsPino" | "pinoLogger" | "pinoHttp"

const isPino = matchesModuleOrSubpath(PINO_MODULE)
const isPinoHttp = matchesModuleOrSubpath(PINO_HTTP_MODULE)
const isNestjsPino = matchesModuleOrSubpath(NESTJS_PINO_MODULE)

export function isPinoModule(source: string): boolean {
  return pinoModuleRole(source) !== null
}

function pinoModuleRole(source: string): PinoRole | null {
  if (isPino(source)) return "pino"
  if (isPinoHttp(source)) return "pinoHttp"
  return isNestjsPino(source) ? "nestjsPino" : null
}

const LEVELS = {
  trace: null,
  debug: null,
  info: null,
  warn: null,
  error: null,
  fatal: null,
  silent: null,
} as const

// The last word of the names pino's documentation, and the code around it, give a logger.
const LOGGER_WORDS: ReadonlySet<string> = new Set(["logger", "log"])

/**
 * pino's function is its module too (`require("pino")`, `pino.pino`, its default), and a logger,
 * a child and a destination are read as one role with it: a target cannot tell `pino.child` from
 * `pino().child`, and every member of each is pino's.
 */
export const PINO_LIBRARY: LibraryModel<PinoRole> = {
  module: pinoModuleRole,
  members: {
    pino: {
      ...LEVELS,
      default: "pino",
      pino: "pino",
      child: "pino",
      destination: "pino",
      transport: "pino",
      multistream: "pino",
      stdSerializers: "pino",
      stdTimeFunctions: "pino",
      Logger: "pino",
      BaseLogger: "pino",
      DestinationStream: "pino",
      MultiStreamRes: "pino",
      bindings: null,
      setBindings: null,
      flush: null,
      isLevelEnabled: null,
      onChild: null,
    },
    // What a receiver its name places may call: the methods only a logger has.
    leveled: {
      ...LEVELS,
      child: "pino",
      bindings: null,
      setBindings: null,
      isLevelEnabled: null,
    },
    nestjsPino: { PinoLogger: "pinoLogger", Logger: "pinoLogger", NativeLogger: "pinoLogger" },
    pinoLogger: {
      ...LEVELS,
      logger: "pino",
      root: "pino",
      setContext: null,
      assign: null,
      runInContext: null,
      log: null,
      verbose: null,
    },
    pinoHttp: {
      default: "pinoHttp",
      pinoHttp: "pinoHttp",
      HttpLogger: "pinoHttp",
      logger: "pino",
      stdSerializers: "pino",
    },
  },
  named: (name) => (LOGGER_WORDS.has(identifierWords(name).at(-1) ?? "") ? "leveled" : null),
}
