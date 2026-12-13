import { describe, expect, it } from "vitest"
import type { GraphEffect, GraphSymbol } from "../../src/model"
import { TRACE_LIMIT, type TraceStep, traceEffect } from "../../src/viewer/trace"

const WRITE = { id: "db.write", target: "orders" }

function symbol(id: string, effect: Partial<GraphEffect> | null): GraphSymbol {
  return {
    id,
    name: id,
    kind: "function",
    extKind: null,
    component: null,
    file: 0,
    startLine: 1,
    endLine: 1,
    visibility: "public",
    dropped: false,
    dropReason: null,
    boundaries: [],
    effects:
      effect === null ? [] : [{ ...WRITE, line: null, via: [], confidence: "high", ...effect }],
    calls: [],
    callers: [],
    change: null,
    slice: null,
  }
}

function loaderOf(...symbols: GraphSymbol[]) {
  const byId = new Map(symbols.map((entry) => [entry.id, entry]))
  return async (id: string) => byId.get(id) ?? null
}

/** Each step as its id, the steps it goes through nested under it. */
function shape(step: TraceStep): unknown {
  if (step.repeated) return `${step.id} (repeated)`
  return step.via.length === 0 ? step.id : { [step.id]: step.via.map(shape) }
}

describe("traceEffect", () => {
  it("follows each callee down to the Symbols that perform the effect", async () => {
    const route = symbol("route", { via: ["service", "audit"] })
    const service = symbol("service", { via: ["repo"] })
    const audit = symbol("audit", { line: 9 })
    const repo = symbol("repo", { line: 30 })

    const trace = await traceEffect(route, WRITE, loaderOf(service, audit, repo))

    expect(shape(trace)).toEqual({ route: [{ service: ["repo"] }, "audit"] })
    expect(trace.via[0]?.via[0]?.effect?.line).toBe(30)
  })

  it("ends a cycle at the Symbol it returns to", async () => {
    const a = symbol("a", { via: ["b"] })
    const b = symbol("b", { via: ["a", "c"] })
    const c = symbol("c", { line: 4 })

    expect(shape(await traceEffect(a, WRITE, loaderOf(b, c)))).toEqual({
      a: [{ b: ["a (repeated)", "c"] }],
    })
  })

  it("keeps a callee the view does not hold as a step of its own", async () => {
    const trace = await traceEffect(symbol("a", { via: ["gone"] }), WRITE, loaderOf())

    expect(trace.via).toEqual([
      { id: "gone", symbol: null, effect: null, via: [], repeated: false, cut: false },
    ])
  })

  it("follows another effect's entry no further", async () => {
    const a = symbol("a", { via: ["b"] })
    const b = {
      ...symbol("b", null),
      effects: [{ id: "db.read", target: "orders", line: 2, via: [], confidence: "high" }],
    }

    const trace = await traceEffect(a, WRITE, loaderOf(b))

    expect(trace.via[0]).toMatchObject({ id: "b", effect: null, via: [] })
  })

  it(`follows at most ${TRACE_LIMIT} Symbols`, async () => {
    const chain = Array.from({ length: TRACE_LIMIT + 10 }, (_, at) =>
      symbol(`s${at}`, at === TRACE_LIMIT + 9 ? { line: 1 } : { via: [`s${at + 1}`] }),
    )
    let deepest = await traceEffect(chain[0] as GraphSymbol, WRITE, loaderOf(...chain))
    let depth = 0
    while (deepest.via[0] !== undefined) {
      deepest = deepest.via[0]
      depth++
    }

    expect(depth).toBe(TRACE_LIMIT)
    expect(deepest).toMatchObject({ id: `s${TRACE_LIMIT}`, cut: true, repeated: false })
  })
})
