import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { callTargetsOf, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { otelEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("otel-drops")

async function callsOf(ids: readonly string[]): Promise<Record<string, string[]>> {
  const result = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    effects: [otelEffectsPlugin],
  })
  return callTargetsOf(result, ids)
}

describe("scan — OpenTelemetry", () => {
  it("drops what a tracer and a meter made in another module do, and keeps what the code around them does", async () => {
    await workspace.writeSources({
      "src/tracing.ts": [
        'import { metrics, trace } from "@opentelemetry/api"',
        "",
        'export const tracer = trace.getTracer("orders")',
        'export const placed = metrics.getMeter("orders").createCounter("orders.placed")',
      ],
      "src/orders.ts": [
        'import { context, propagation, type Span, SpanStatusCode } from "@opentelemetry/api"',
        'import { makeReceipt, save } from "./store"',
        'import { placed, tracer } from "./tracing"',
        "",
        "export function place(id: string, headers: Record<string, string>) {",
        '  return tracer.startActiveSpan("place", async (span) => {',
        '    span.setAttribute("order.id", id)',
        "    try {",
        "      await save(id)",
        "      placed.add(1)",
        "      propagation.inject(context.active(), headers)",
        "    } catch (error) {",
        "      span.recordException(error as Error)",
        "      span.setStatus({ code: SpanStatusCode.ERROR })",
        "      throw error",
        "    } finally {",
        "      span.end()",
        "    }",
        "  })",
        "}",
        "",
        "export function settle(id: string, seen: Set<string>) {",
        '  const span = tracer.startSpan("settle")',
        '  const receipt = tracer.startActiveSpan("receipt", () => makeReceipt(id))',
        "  receipt.send()",
        "  seen.add(id)",
        "  span.end()",
        "}",
        "",
        "export function annotate(span: Span, other: { add(n: number): void }) {",
        '  span.setAttributes({ "order.kind": "retail" })',
        "  other.add(1)",
        "}",
      ],
      "src/store.ts": [
        "export async function save(id: string) {}",
        "export function makeReceipt(id: string) {",
        "  return { send() {} }",
        "}",
      ],
      "src/timing.ts": [
        "export function measure(span: { end(): void }, counter: Set<number>) {",
        "  span.end()",
        "  counter.add(1)",
        "}",
      ],
    })

    expect(
      await callsOf([
        "ts:src/tracing.ts#tracer",
        "ts:src/tracing.ts#placed",
        "ts:src/orders.ts#place",
        "ts:src/orders.ts#settle",
        "ts:src/orders.ts#annotate",
        "ts:src/timing.ts#measure",
      ]),
    ).toEqual({
      tracer: [],
      placed: [],
      place: ["save"],
      settle: ["makeReceipt", "receipt.send", "seen.add"],
      annotate: ["other.add"],
      measure: ["span.end", "counter.add"],
    })
  })

  it("keeps what a field constructed from the workspace's own class does, and drops through one only its name places", async () => {
    await workspace.writeSources({
      "src/hit-counter.ts": [
        "export class HitCounter {",
        "  add(n: number) {",
        '    return fetch("/hits", { method: "POST", body: String(n) })',
        "  }",
        "}",
      ],
      "src/pages.ts": [
        'import { metrics } from "@opentelemetry/api"',
        'import { HitCounter } from "./hit-counter"',
        "",
        'const openCounter = () => metrics.getMeter("pages").createCounter("hits")',
        "",
        "export class Pages {",
        "  private ownCounter = new HitCounter()",
        "  private hitCounter = openCounter()",
        "",
        "  view() {",
        "    this.ownCounter.add(1)",
        "    this.hitCounter.add(1)",
        "  }",
        "}",
      ],
    })

    expect(await callsOf(["ts:src/pages.ts#Pages.view"])).toEqual({
      "Pages.view": ["this.ownCounter.add"],
    })
  })

  it("drops what a span a function of the workspace promises does", async () => {
    await workspace.writeSources({
      "src/make.ts": ["export async function make() {}"],
      "src/a.ts": [
        'import { trace } from "@opentelemetry/api"',
        'import { make } from "./make"',
        "",
        "export async function run() {",
        "  const span = await make()",
        "  span.end()",
        "}",
      ],
    })
    expect(await callsOf(["ts:src/a.ts#run"])).toEqual({ run: ["make"] })
  })
})
