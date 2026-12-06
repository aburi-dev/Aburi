import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import type { CallCandidate, ImportEdge, PluginContext } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsWinstonManifest, WinstonEffectsPlugin, winstonEffectsPlugin } from "../src/index"

const testPluginContext: PluginContext = {
  registry: noopRegistry,
  config: {},
  workspaceRoot: "/tmp",
  log: silentLogger,
}

const WINSTON = importEdge({ source: "winston", symbols: ["default as winston"] })
const WINSTON_NAMED = importEdge({
  source: "winston",
  symbols: ["createLogger", "format", "transports", "loggers", "Logger", "Container"],
})
const WINSTON_NAMESPACE = importEdge({
  source: "winston",
  symbols: "*",
  namespaceBinding: "winston",
})
const LOGFORM = importEdge({ source: "logform", symbols: ["format"] })
const TRANSPORT = importEdge({ source: "winston-transport", symbols: ["default as Transport"] })
const DAILY_ROTATE_FILE = importEdge({
  source: "winston-daily-rotate-file",
  symbols: ["default as DailyRotateFile"],
})
const NEST_WINSTON = importEdge({
  source: "nest-winston",
  symbols: ["WinstonModule", "WinstonLogger", "utilities"],
})
const NEST = importEdge({ source: "@nestjs/common", symbols: ["LoggerService"] })

type Call = Partial<CallCandidate> & Pick<CallCandidate, "target">

function drops(call: Call, imports: ImportEdge[]): boolean {
  return winstonEffectsPlugin.dropsCall(makeCall(call), makeCtx({ imports }))
}

describe("WinstonEffectsPlugin", () => {
  it("exposes the effects-winston manifest, asks for imported values and classifies nothing", () => {
    expect(winstonEffectsPlugin.manifest).toBe(effectsWinstonManifest)
    expect(winstonEffectsPlugin.readsImportedValues).toBe(true)
    expect(winstonEffectsPlugin.classify(makeCall({ target: "logger.info" }), makeCtx())).toBeNull()
  })

  it("init resolves without touching plugin state", async () => {
    await expect(winstonEffectsPlugin.init(testPluginContext)).resolves.toBeUndefined()
  })

  it.each<[string, Call, ImportEdge[]]>([
    ["createLogger", { target: "winston.createLogger" }, [WINSTON]],
    ["createLogger imported by its name", { target: "createLogger" }, [WINSTON_NAMED]],
    ["the default logger", { target: "winston.info" }, [WINSTON_NAMESPACE]],
    ["a logger winston.loggers holds", { target: "winston.loggers.get.warn" }, [WINSTON]],
    ["a logger a container adds", { target: "loggers.add" }, [WINSTON_NAMED]],
    ["a transport", { target: "winston.transports.Console", inNew: true }, [WINSTON]],
    ["a format", { target: "format.combine" }, [WINSTON_NAMED]],
    ["a format logform makes", { target: "format.printf" }, [LOGFORM]],
    ["the default logger's exception handler", { target: "winston.exceptions.handle" }, [WINSTON]],
    [
      "a logger createLogger made",
      { target: "logger.info", receiverCall: { target: "winston.createLogger", line: 1 } },
      [WINSTON],
    ],
    [
      "a child of a logger createLogger made",
      { target: "log.warn", receiverCall: { target: "createLogger.child", line: 1 } },
      [WINSTON_NAMED],
    ],
    [
      "the profiler a logger's startTimer gives back",
      { target: "timer.done", receiverCall: { target: "logger.startTimer", line: 1 } },
      [WINSTON],
    ],
    [
      "a logger a type says",
      { target: "this.logger.error", receiverType: "Logger" },
      [WINSTON_NAMED],
    ],
    [
      "a logger winston's namespace types",
      { target: "logger.warn", receiverType: "winston.Logger" },
      [WINSTON],
    ],
    [
      "a transport of the workspace's own",
      {
        target: "this.emit",
        receiverType: "SlackTransport",
        inheritedFrom: { written: "Transport", source: "winston-transport", imported: "default" },
      },
      [TRANSPORT],
    ],
    ["a daily rotating file", { target: "DailyRotateFile", inNew: true }, [DAILY_ROTATE_FILE]],
    [
      "nest-winston's logger",
      { target: "this.logger.log", receiverType: "WinstonLogger" },
      [NEST_WINSTON],
    ],
    ["nest-winston's createLogger", { target: "WinstonModule.createLogger" }, [NEST_WINSTON]],
    ["nest-winston's format", { target: "utilities.format.nestLike" }, [NEST_WINSTON]],
    [
      "the winston logger nest-winston's logger holds",
      {
        target: "logger.warn",
        receiverCall: { target: "WinstonModule.createLogger.getWinstonLogger", line: 1 },
      },
      [NEST_WINSTON],
    ],
    ["a logger by its name", { target: "this.logger.debug" }, [WINSTON]],
    ["a level of syslog's by its name", { target: "auditLog.notice" }, [WINSTON]],
    [
      "a profiler of a logger by its name",
      { target: "timer.done", receiverCall: { target: "this.logger.startTimer", line: 1 } },
      [WINSTON],
    ],
  ])("drops %s", (_label, call, imports) => {
    expect(drops(call, imports)).toBe(true)
  })

  it.each<[string, Call, ImportEdge[]]>([
    [
      "NestJS's LoggerService",
      { target: "this.logger.log", receiverType: "LoggerService" },
      [NEST, WINSTON],
    ],
    ["a logger by its name beside no logger method", { target: "this.logger.add" }, [WINSTON]],
    ["a logger by its name in a file that imports no winston", { target: "logger.info" }, [NEST]],
    [
      "what a profiler's done gives back",
      { target: "result.then", receiverCall: { target: "winston.startTimer.done", line: 1 } },
      [WINSTON],
    ],
    ["a cache beside winston", { target: "this.cache.add" }, [WINSTON]],
  ])("keeps %s", (_label, call, imports) => {
    expect(drops(call, imports)).toBe(false)
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({ target: "winston.createLogger" })
    const ctx = makeCtx({ imports: [WINSTON] })
    expect(new WinstonEffectsPlugin().dropsCall(call, ctx)).toBe(
      winstonEffectsPlugin.dropsCall(call, ctx),
    )
  })
})
