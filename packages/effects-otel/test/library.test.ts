import * as api from "@opentelemetry/api"
import { logs as apiLogs, createNoopLogger as createNoopLogsLogger } from "@opentelemetry/api-logs"
import { describe, expect, it } from "vitest"
import { OTEL_LIBRARY, type OtelRole } from "../src/index"

/** The public methods an object has, on itself and up its prototype chain. */
function methodsOf(value: object): string[] {
  const names = new Set<string>()
  for (let at: object | null = value; at !== null && at !== Object.prototype; ) {
    for (const name of Object.getOwnPropertyNames(at)) {
      const member: unknown = Reflect.get(value, name)
      if (name !== "constructor" && !name.startsWith("_") && typeof member === "function") {
        names.add(name)
      }
    }
    at = Object.getPrototypeOf(at)
  }
  return [...names]
}

const meter = api.metrics.getMeter("m")

const RUNTIME: readonly [OtelRole, readonly object[]][] = [
  ["traceApi", [api.trace]],
  ["metricsApi", [api.metrics]],
  ["contextApi", [api.context]],
  ["propagationApi", [api.propagation]],
  ["diagApi", [api.diag]],
  ["logsApi", [api.logs, apiLogs]],
  ["tracerProvider", [api.trace.getTracerProvider()]],
  ["tracer", [api.trace.getTracer("t"), new api.ProxyTracer(new api.ProxyTracerProvider(), "t")]],
  ["span", [api.trace.wrapSpanContext(api.INVALID_SPAN_CONTEXT)]],
  ["meterProvider", [api.metrics.getMeterProvider()]],
  ["meter", [meter, api.createNoopMeter()]],
  [
    "instrument",
    [
      meter.createCounter("c"),
      meter.createUpDownCounter("u"),
      meter.createHistogram("h"),
      meter.createGauge("g"),
      meter.createObservableCounter("oc"),
      meter.createObservableUpDownCounter("ou"),
      meter.createObservableGauge("og"),
    ],
  ],
  ["context", [api.ROOT_CONTEXT, api.context.active()]],
  ["baggage", [api.propagation.createBaggage()]],
  ["traceState", [api.createTraceState()]],
  ["diagLogger", [api.diag.createComponentLogger({ namespace: "x" }), new api.DiagConsoleLogger()]],
  ["loggerProvider", [api.logs.getLoggerProvider()]],
  ["logger", [api.logs.getLogger("l"), api.createNoopLogger(), createNoopLogsLogger()]],
  ["textMap", [api.defaultTextMapGetter, api.defaultTextMapSetter]],
]

describe("OTEL_LIBRARY", () => {
  it.each(RUNTIME)("lists every method OpenTelemetry's %s has, and no other", (role, objects) => {
    const runtime = [...new Set(objects.flatMap(methodsOf))].sort()
    expect(Object.keys(OTEL_LIBRARY.members[role]).sort()).toEqual(runtime)
  })

  it.each([
    ["@opentelemetry/api", api],
    ["@opentelemetry/api-logs", { logs: apiLogs, createNoopLogger: createNoopLogsLogger }],
  ])("lists every function and every object with methods %s exports", (source, module) => {
    const exported = Object.entries(module).filter(
      ([, value]) =>
        typeof value === "function" ||
        (typeof value === "object" && value !== null && methodsOf(value).length > 0),
    )
    const root = OTEL_LIBRARY.module(source)
    expect(root).toBe("api")
    const listed = root === null ? {} : OTEL_LIBRARY.members[root]
    expect(exported.map(([name]) => name).filter((name) => !Object.hasOwn(listed, name))).toEqual(
      [],
    )
  })

  it.each([
    ["span", "span"],
    ["rootSpan", "span"],
    ["tracer", "tracer"],
    ["meter", "meter"],
    ["requestCounter", "instrument"],
    ["latencyHistogram", "instrument"],
    ["queueGauge", "instrument"],
    ["spans", null],
    ["spanner", null],
    ["context", null],
    ["provider", null],
  ])("reads the name %s as %s", (name, role) => {
    expect(OTEL_LIBRARY.named(name)).toBe(role)
  })

  it.each(["@opentelemetry/api", "@opentelemetry/api/experimental", "@opentelemetry/api-logs"])(
    "reads %s as the API",
    (source) => {
      expect(OTEL_LIBRARY.module(source)).toBe("api")
    },
  )

  it.each(["@opentelemetry/sdk-node", "@opentelemetry/api-extra", "./otel"])(
    "reads %s as no module of its own",
    (source) => {
      expect(OTEL_LIBRARY.module(source)).toBeNull()
    },
  )
})
