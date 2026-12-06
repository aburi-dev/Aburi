import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import type { CallCandidate, ImportEdge, PluginContext } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsPinoManifest, PinoEffectsPlugin, pinoEffectsPlugin } from "../src/index"

const testPluginContext: PluginContext = {
  registry: noopRegistry,
  config: {},
  workspaceRoot: "/tmp",
  log: silentLogger,
}

const PINO = importEdge({ source: "pino", symbols: ["default as pino", "Logger"] })
const PINO_DEFAULT = importEdge({ source: "pino", symbols: ["default as pino"] })
const PINO_NAMED = importEdge({ source: "pino", symbols: ["pino", "destination"] })
const PINO_REQUIRED = importEdge({ source: "pino", symbols: "*", namespaceBinding: "pino" })
const PINO_HTTP = importEdge({ source: "pino-http", symbols: ["default as pinoHttp"] })
const NESTJS_PINO = importEdge({ source: "nestjs-pino", symbols: ["PinoLogger", "Logger"] })
const NEST = importEdge({ source: "@nestjs/common", symbols: ["Logger"] })

type Call = Partial<CallCandidate> & Pick<CallCandidate, "target">

function drops(call: Call, imports: ImportEdge[]): boolean {
  return pinoEffectsPlugin.dropsCall(makeCall(call), makeCtx({ imports }))
}

describe("PinoEffectsPlugin", () => {
  it("exposes the effects-pino manifest, asks for imported values and classifies nothing", () => {
    expect(pinoEffectsPlugin.manifest).toBe(effectsPinoManifest)
    expect(pinoEffectsPlugin.readsImportedValues).toBe(true)
    expect(pinoEffectsPlugin.classify(makeCall({ target: "logger.info" }), makeCtx())).toBeNull()
  })

  it("init resolves without touching plugin state", async () => {
    await expect(pinoEffectsPlugin.init(testPluginContext)).resolves.toBeUndefined()
  })

  it.each<[string, Call, ImportEdge[]]>([
    ["pino itself", { target: "pino" }, [PINO]],
    ["pino by its own name", { target: "pino" }, [PINO_NAMED]],
    ["pino as require gives it", { target: "pino" }, [PINO_REQUIRED]],
    ["a destination", { target: "destination" }, [PINO_NAMED]],
    ["a destination's flush", { target: "pino.destination.flushSync" }, [PINO]],
    [
      "a logger pino made",
      { target: "logger.info", receiverCall: { target: "pino", line: 1 } },
      [PINO],
    ],
    [
      "a child of a logger pino made",
      { target: "log.warn", receiverCall: { target: "pino.child", line: 1 } },
      [PINO],
    ],
    ["a logger a type says", { target: "logger.error", receiverType: "Logger" }, [PINO]],
    [
      "a logger pino's namespace types",
      { target: "logger.error", receiverType: "pino.Logger" },
      [PINO],
    ],
    [
      "nestjs-pino's PinoLogger",
      { target: "this.logger.assign", receiverType: "PinoLogger" },
      [NESTJS_PINO],
    ],
    ["nestjs-pino's Logger", { target: "this.logger.log", receiverType: "Logger" }, [NESTJS_PINO]],
    [
      "the pino logger PinoLogger holds",
      { target: "logger.fatal", receiverCall: { target: "PinoLogger.root.child", line: 1 } },
      [NESTJS_PINO],
    ],
    ["pino-http's middleware", { target: "pinoHttp" }, [PINO_HTTP]],
    ["a logger by its name", { target: "this.logger.debug" }, [PINO]],
    ["a child logger by its name", { target: "auditLog.child.trace" }, [PINO]],
  ])("drops %s", (_label, call, imports) => {
    expect(drops(call, imports)).toBe(true)
  })

  it.each<[string, Call, ImportEdge[]]>([
    [
      "NestJS's own logger",
      { target: "this.logger.log", receiverType: "Logger" },
      [NEST, PINO_DEFAULT],
    ],
    ["a logger by its name beside no logger method", { target: "this.log.push" }, [PINO]],
    ["a logger by its name in a file that imports no pino", { target: "logger.info" }, [NEST]],
    [
      "what runInContext's function gives back",
      { target: "order.save", receiverCall: { target: "this.logger.runInContext", line: 1 } },
      [NESTJS_PINO],
    ],
  ])("keeps %s", (_label, call, imports) => {
    expect(drops(call, imports)).toBe(false)
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({ target: "pino" })
    const ctx = makeCtx({ imports: [PINO] })
    expect(new PinoEffectsPlugin().dropsCall(call, ctx)).toBe(
      pinoEffectsPlugin.dropsCall(call, ctx),
    )
  })
})
