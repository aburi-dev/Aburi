import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import { identifierWords, matchesModuleOrSubpath } from "@aburi/plugin-registry/plugin-input"

export const OTEL_API_MODULE = "@opentelemetry/api" as const
export const OTEL_API_LOGS_MODULE = "@opentelemetry/api-logs" as const

export const OTEL_MODULES_LIST: readonly string[] = [OTEL_API_MODULE, OTEL_API_LOGS_MODULE]

export const isOtelModule: (source: string) => boolean = matchesModuleOrSubpath(
  ...OTEL_MODULES_LIST,
)

export type OtelRole =
  | "api"
  | "traceApi"
  | "metricsApi"
  | "contextApi"
  | "propagationApi"
  | "diagApi"
  | "logsApi"
  | "tracerProvider"
  | "tracer"
  | "span"
  | "meterProvider"
  | "meter"
  | "instrument"
  | "observableResult"
  | "context"
  | "contextManager"
  | "propagator"
  | "baggage"
  | "traceState"
  | "diagLogger"
  | "loggerProvider"
  | "logger"
  | "textMap"

type Members = Readonly<Record<string, OtelRole | null>>

// What the module and its default export hold, the types it declares included.
const API: Members = {
  default: "api",
  trace: "traceApi",
  metrics: "metricsApi",
  context: "contextApi",
  propagation: "propagationApi",
  diag: "diagApi",
  logs: "logsApi",
  ROOT_CONTEXT: "context",
  ProxyTracer: "tracer",
  ProxyTracerProvider: "tracerProvider",
  DiagConsoleLogger: "diagLogger",
  createNoopMeter: "meter",
  createNoopLogger: "logger",
  createTraceState: "traceState",
  createContextKey: null,
  isSpanContextValid: null,
  isValidSpanId: null,
  isValidTraceId: null,
  baggageEntryMetadataFromString: null,
  defaultTextMapGetter: "textMap",
  defaultTextMapSetter: "textMap",
  TraceAPI: "traceApi",
  MetricsAPI: "metricsApi",
  ContextAPI: "contextApi",
  PropagationAPI: "propagationApi",
  DiagAPI: "diagApi",
  LogsAPI: "logsApi",
  TracerProvider: "tracerProvider",
  Tracer: "tracer",
  Span: "span",
  MeterProvider: "meterProvider",
  Meter: "meter",
  Counter: "instrument",
  UpDownCounter: "instrument",
  Histogram: "instrument",
  Gauge: "instrument",
  Observable: "instrument",
  ObservableCounter: "instrument",
  ObservableUpDownCounter: "instrument",
  ObservableGauge: "instrument",
  ObservableResult: "observableResult",
  BatchObservableResult: "observableResult",
  Context: "context",
  ContextManager: "contextManager",
  TextMapPropagator: "propagator",
  TextMapGetter: "textMap",
  TextMapSetter: "textMap",
  Baggage: "baggage",
  TraceState: "traceState",
  DiagLogger: "diagLogger",
  LoggerProvider: "loggerProvider",
  Logger: "logger",
}

const DIAG_LOG: Members = { verbose: null, debug: null, info: null, warn: null, error: null }

// The names OpenTelemetry's own documentation gives the objects whose methods are its own; a
// context or a provider is reached through `context`, `trace` or `metrics` rather than a name.
const NAMED_ROLES: ReadonlyMap<string, OtelRole> = new Map<string, OtelRole>([
  ["span", "span"],
  ["tracer", "tracer"],
  ["meter", "meter"],
  ["counter", "instrument"],
  ["histogram", "instrument"],
  ["gauge", "instrument"],
])

// `null` where a call gives back what is not the library's: `startActiveSpan`, `with` and `bind`
// give back what the function handed to them does, `getValue` what was stored.
export const OTEL_LIBRARY: LibraryModel<OtelRole> = {
  module: (source) => (isOtelModule(source) ? "api" : null),
  members: {
    api: API,
    traceApi: {
      setGlobalTracerProvider: null,
      getTracerProvider: "tracerProvider",
      getTracer: "tracer",
      disable: null,
      wrapSpanContext: "span",
      isSpanContextValid: null,
      deleteSpan: "context",
      getSpan: "span",
      getActiveSpan: "span",
      getSpanContext: null,
      setSpan: "context",
      setSpanContext: "context",
    },
    metricsApi: {
      setGlobalMeterProvider: null,
      getMeterProvider: "meterProvider",
      getMeter: "meter",
      disable: null,
    },
    contextApi: {
      setGlobalContextManager: null,
      active: "context",
      with: null,
      bind: null,
      attach: null,
      disable: null,
    },
    propagationApi: {
      setGlobalPropagator: null,
      inject: null,
      extract: "context",
      fields: null,
      disable: null,
      createBaggage: "baggage",
      getBaggage: "baggage",
      getActiveBaggage: "baggage",
      setBaggage: "context",
      deleteBaggage: "context",
    },
    diagApi: { ...DIAG_LOG, setLogger: null, createComponentLogger: "diagLogger", disable: null },
    logsApi: {
      setGlobalLoggerProvider: null,
      getLoggerProvider: "loggerProvider",
      getLogger: "logger",
      disable: null,
    },
    tracerProvider: {
      getTracer: "tracer",
      getDelegate: "tracerProvider",
      getDelegateTracer: "tracer",
      setDelegate: null,
    },
    tracer: { startSpan: "span", startActiveSpan: null },
    span: {
      spanContext: null,
      setAttribute: "span",
      setAttributes: "span",
      addEvent: "span",
      addLink: "span",
      addLinks: "span",
      setStatus: "span",
      updateName: "span",
      end: null,
      isRecording: null,
      recordException: null,
    },
    meterProvider: { getMeter: "meter" },
    meter: {
      createCounter: "instrument",
      createUpDownCounter: "instrument",
      createHistogram: "instrument",
      createGauge: "instrument",
      createObservableCounter: "instrument",
      createObservableUpDownCounter: "instrument",
      createObservableGauge: "instrument",
      addBatchObservableCallback: null,
      removeBatchObservableCallback: null,
    },
    instrument: { add: null, record: null, addCallback: null, removeCallback: null },
    observableResult: { observe: null },
    context: { getValue: null, setValue: "context", deleteValue: "context" },
    contextManager: {
      active: "context",
      with: null,
      bind: null,
      attach: null,
      enable: "contextManager",
      disable: "contextManager",
    },
    propagator: { inject: null, extract: "context", fields: null },
    baggage: {
      getEntry: null,
      getAllEntries: null,
      setEntry: "baggage",
      removeEntry: "baggage",
      removeEntries: "baggage",
      clear: "baggage",
    },
    traceState: { get: null, set: "traceState", unset: "traceState", serialize: null },
    diagLogger: DIAG_LOG,
    loggerProvider: { getLogger: "logger" },
    logger: { emit: null, enabled: null },
    textMap: { get: null, keys: null, set: null },
  },
  named: (name) => NAMED_ROLES.get(identifierWords(name).at(-1) ?? "") ?? null,
}
