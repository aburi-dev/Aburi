import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import { identifierWords, matchesModuleOrSubpath } from "@aburi/plugin-registry/plugin-input"

export const WINSTON_MODULE = "winston" as const
export const LOGFORM_MODULE = "logform" as const
export const WINSTON_TRANSPORT_MODULE = "winston-transport" as const
export const WINSTON_DAILY_ROTATE_FILE_MODULE = "winston-daily-rotate-file" as const
export const NEST_WINSTON_MODULE = "nest-winston" as const

export const WINSTON_MODULES_LIST: readonly string[] = [
  WINSTON_MODULE,
  LOGFORM_MODULE,
  WINSTON_TRANSPORT_MODULE,
  WINSTON_DAILY_ROTATE_FILE_MODULE,
  NEST_WINSTON_MODULE,
]

export type WinstonRole =
  | "winston"
  | "logger"
  | "leveled"
  | "profiler"
  | "container"
  | "handler"
  | "format"
  | "transports"
  | "transport"
  | "config"
  | "nestWinston"
  | "nestLogger"

const MODULE_ROLES: readonly (readonly [(source: string) => boolean, WinstonRole])[] = [
  [matchesModuleOrSubpath(WINSTON_MODULE), "winston"],
  [matchesModuleOrSubpath(LOGFORM_MODULE), "format"],
  [matchesModuleOrSubpath(WINSTON_TRANSPORT_MODULE), "transport"],
  [matchesModuleOrSubpath(WINSTON_DAILY_ROTATE_FILE_MODULE), "transport"],
  [matchesModuleOrSubpath(NEST_WINSTON_MODULE), "nestWinston"],
]

export function isWinstonModule(source: string): boolean {
  return winstonModuleRole(source) !== null
}

function winstonModuleRole(source: string): WinstonRole | null {
  return MODULE_ROLES.find(([matches]) => matches(source))?.[1] ?? null
}

// A logger has a method for each level it is configured with; these are winston's three sets.
const NPM_LEVELS = ["error", "warn", "info", "http", "verbose", "debug", "silly"] as const
const CLI_LEVELS = ["help", "data", "prompt", "input"] as const
const SYSLOG_LEVELS = ["emerg", "alert", "crit", "warning", "notice"] as const

// A level's method gives the logger back; its `is…Enabled` gives back a boolean.
const LEVELS: Readonly<Record<string, WinstonRole | null>> = Object.fromEntries(
  [...NPM_LEVELS, ...CLI_LEVELS, ...SYSLOG_LEVELS].flatMap(
    (level): (readonly [string, WinstonRole | null])[] => [
      [level, "logger"],
      [`is${level.charAt(0).toUpperCase()}${level.slice(1)}Enabled`, null],
    ],
  ),
)

// The last word of the names winston's documentation, and the code around it, give a logger.
const LOGGER_WORDS: ReadonlySet<string> = new Set(["logger", "log"])

/**
 * winston's module holds its default logger's methods beside its factories, so a call on the module
 * is read through `winston`, which lists both. `logform`'s module and its formats are read as one
 * role, as are `winston-transport`'s module and a transport, and `nest-winston`'s module and its
 * `WinstonModule` and `utilities`: a target cannot tell `format.json` from `format.json()`, and
 * every member of each is the library's.
 */
export const WINSTON_LIBRARY: LibraryModel<WinstonRole> = {
  module: winstonModuleRole,
  members: {
    winston: {
      ...LEVELS,
      default: "winston",
      createLogger: "logger",
      Logger: "logger",
      child: "logger",
      log: "logger",
      add: "logger",
      remove: "logger",
      clear: "logger",
      profile: "logger",
      startTimer: "profiler",
      loggers: "container",
      Container: "container",
      exceptions: "handler",
      rejections: "handler",
      ExceptionHandler: "handler",
      RejectionHandler: "handler",
      format: "format",
      transports: "transports",
      Transport: "transport",
      config: "config",
      addColors: null,
      configure: null,
      query: null,
      stream: null,
      handleExceptions: null,
      unhandleExceptions: null,
      handleRejections: null,
      unhandleRejections: null,
      // Removed in winston 3; each throws, naming what replaced it.
      cli: null,
      addRewriter: null,
      addFilter: null,
      clone: null,
      extend: null,
    },
    logger: {
      ...LEVELS,
      child: "logger",
      log: "logger",
      add: "logger",
      remove: "logger",
      clear: "logger",
      close: "logger",
      profile: "logger",
      startTimer: "profiler",
      exceptions: "handler",
      rejections: "handler",
      format: "format",
      configure: null,
      write: null,
      getHighestLogLevel: null,
      isLevelEnabled: null,
      setLevels: null,
      query: null,
      stream: null,
      handleExceptions: null,
      unhandleExceptions: null,
      cli: null,
    },
    // What a receiver its name places may call: the methods only a logger has.
    leveled: {
      ...LEVELS,
      child: "logger",
      log: "logger",
      profile: "logger",
      startTimer: "profiler",
      isLevelEnabled: null,
    },
    profiler: { logger: "logger", done: null },
    container: { add: "logger", get: "logger", has: null, close: null },
    handler: {
      handle: null,
      unhandle: null,
      getAllInfo: null,
      getProcessInfo: null,
      getOsInfo: null,
      getTrace: null,
    },
    format: {
      format: "format",
      Format: "format",
      colorizer: "format",
      padder: "format",
      align: "format",
      cli: "format",
      colorize: "format",
      combine: "format",
      errors: "format",
      json: "format",
      label: "format",
      logstash: "format",
      metadata: "format",
      ms: "format",
      nestLike: "format",
      padLevels: "format",
      prettyPrint: "format",
      printf: "format",
      simple: "format",
      splat: "format",
      timestamp: "format",
      uncolorize: "format",
      addColors: null,
      levels: null,
      transform: null,
    },
    transports: {
      Console: "transport",
      File: "transport",
      Http: "transport",
      Stream: "transport",
      DailyRotateFile: "transport",
    },
    transport: {
      default: "transport",
      LegacyTransportStream: "transport",
      log: null,
      logv: null,
      close: null,
      open: null,
      stat: null,
      query: null,
      stream: null,
      finishIfEnding: null,
    },
    config: { addColors: null },
    nestWinston: {
      WinstonModule: "nestWinston",
      WinstonLogger: "nestLogger",
      utilities: "nestWinston",
      format: "format",
      createLogger: "nestLogger",
      forRoot: null,
      forRootAsync: null,
    },
    nestLogger: {
      getWinstonLogger: "logger",
      log: null,
      fatal: null,
      error: null,
      warn: null,
      debug: null,
      verbose: null,
      setContext: null,
    },
  },
  named: (name) => (LOGGER_WORDS.has(identifierWords(name).at(-1) ?? "") ? "leveled" : null),
}
