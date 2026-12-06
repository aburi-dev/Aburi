import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import type { CallCandidate, ImportEdge, PluginContext } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsOtelManifest, OtelEffectsPlugin, otelEffectsPlugin } from "../src/index"

const testPluginContext: PluginContext = {
  registry: noopRegistry,
  config: {},
  workspaceRoot: "/tmp",
  log: silentLogger,
}

const API = importEdge({
  source: "@opentelemetry/api",
  symbols: ["trace", "metrics", "context", "propagation", "diag", "Span"],
})
const API_DEFAULT = importEdge({ source: "@opentelemetry/api", symbols: ["default as otel"] })
const API_NAMESPACE = importEdge({
  source: "@opentelemetry/api",
  symbols: "*",
  namespaceBinding: "api",
})
const LOGS = importEdge({ source: "@opentelemetry/api-logs", symbols: ["logs"] })

type Call = Partial<CallCandidate> & Pick<CallCandidate, "target">

function drops(call: Call, imports: ImportEdge[]): boolean {
  return otelEffectsPlugin.dropsCall(makeCall(call), makeCtx({ imports }))
}

describe("OtelEffectsPlugin", () => {
  it("exposes the effects-otel manifest, asks for imported values and classifies nothing", () => {
    expect(otelEffectsPlugin.manifest).toBe(effectsOtelManifest)
    expect(otelEffectsPlugin.readsImportedValues).toBe(true)
    expect(
      otelEffectsPlugin.classify(makeCall({ target: "trace.getTracer" }), makeCtx()),
    ).toBeNull()
  })

  it("init resolves without touching plugin state", async () => {
    await expect(otelEffectsPlugin.init(testPluginContext)).resolves.toBeUndefined()
  })

  it.each<[string, Call, ImportEdge[]]>([
    ["a tracer it gets", { target: "trace.getTracer" }, [API]],
    ["a span the tracer it gets starts", { target: "trace.getTracer.startSpan" }, [API]],
    [
      "the active span",
      { target: "span.setAttribute", receiverCall: { target: "trace.getActiveSpan", line: 1 } },
      [API],
    ],
    ["a span's setters, chained", { target: "span.setAttribute.setStatus.end" }, [API]],
    ["an instrument a meter creates", { target: "metrics.getMeter.createCounter.add" }, [API]],
    ["the active context", { target: "context.active" }, [API]],
    ["a function run in a context", { target: "context.with" }, [API]],
    ["a carrier's injection", { target: "propagation.inject" }, [API]],
    ["the diagnostic logger", { target: "diag.setLogger" }, [API]],
    ["the default export's APIs", { target: "otel.trace.getTracer" }, [API_DEFAULT]],
    ["a namespace import's APIs", { target: "api.metrics.getMeter" }, [API_NAMESPACE]],
    ["a logs API logger", { target: "logs.getLogger.emit" }, [LOGS]],
    ["a span the type says", { target: "this.span.end", receiverType: "Span" }, [API]],
    ["a span the callback hands in", { target: "span.recordException", localHead: true }, [API]],
    ["a counter by its name", { target: "this.requestCounter.add" }, [API]],
  ])("drops %s", (_label, call, imports) => {
    expect(drops(call, imports)).toBe(true)
  })

  it.each<[string, Call, ImportEdge[]]>([
    [
      "what startActiveSpan's function gives back",
      {
        target: "order.save",
        receiverCall: { target: "trace.getTracer.startActiveSpan", line: 1 },
      },
      [API],
    ],
    [
      "what a context holds",
      { target: "user.save", receiverCall: { target: "context.active.getValue", line: 1 } },
      [API],
    ],
    ["a span's name beside no span method", { target: "span.add" }, [API]],
    ["a span in a file that imports no OpenTelemetry", { target: "span.end" }, []],
    [
      "another package's span",
      { target: "span.end", receiverType: "Span" },
      [importEdge({ source: "./span", symbols: ["Span"] })],
    ],
  ])("keeps %s", (_label, call, imports) => {
    expect(drops(call, imports)).toBe(false)
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({ target: "trace.getTracer" })
    const ctx = makeCtx({ imports: [API] })
    expect(new OtelEffectsPlugin().dropsCall(call, ctx)).toBe(
      otelEffectsPlugin.dropsCall(call, ctx),
    )
  })
})
