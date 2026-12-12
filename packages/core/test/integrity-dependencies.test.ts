import { dependency, effect, makeIR, symbolId } from "@aburi/test-support"
import type { Dependency, Effect, Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { checkIRIntegrity } from "../src/index"
import { makeSymbol } from "./fixtures/ir"

const CALLER = "ts:src/a.ts#caller"
const HELPER = "ts:src/a.ts#helper"

function callerResolvingTo(to: string): IRSymbol {
  return makeSymbol(CALLER, { calls: [{ target: "helper", line: 3, resolved: to }] })
}

function callEdge(from: string, to: string): Dependency {
  return dependency({ from, to, via: "call" })
}

describe("checkIRIntegrity — dependencies[]", () => {
  it("accepts a call edge projected from a resolved call between two declared Symbols", () => {
    const ir = makeIR({
      symbols: [callerResolvingTo(HELPER), makeSymbol(HELPER)],
      dependencies: [callEdge(CALLER, HELPER)],
    })
    expect(checkIRIntegrity(ir)).toEqual([])
  })

  it.each<[string, number, IRSymbol[], Dependency[]]>([
    [
      "an import whose Symbol-shaped endpoint names no declared Symbol",
      4,
      [makeSymbol("ts:src/a.ts#foo")],
      [dependency({ from: "ts:src/a.ts#foo", to: "ts:src/b.ts#missing", via: "import" })],
    ],
    [
      "a malformed Symbol-shaped endpoint, rather than passing it as a Component id",
      4,
      [makeSymbol("ts:src/a.ts#foo")],
      [dependency({ from: "ts:src/a.ts#foo", to: "ts:src\\b.ts#bar", via: "import" })],
    ],
    [
      "a call edge from a Component",
      12,
      [makeSymbol("ts:src/a.ts#foo")],
      [callEdge("billing", "ts:src/a.ts#foo")],
    ],
    [
      "a call edge to an undeclared Symbol",
      12,
      [callerResolvingTo("ts:src/missing.ts#gone")],
      [callEdge(CALLER, "ts:src/missing.ts#gone")],
    ],
    [
      "a call edge to a dropped Symbol",
      12,
      [callerResolvingTo(HELPER), makeSymbol(HELPER, { dropped: true, dropReason: "test" })],
      [callEdge(CALLER, HELPER)],
    ],
    [
      "a (from, to, via) triple listed twice, whatever the direction and effect",
      13,
      [callerResolvingTo(HELPER), makeSymbol(HELPER)],
      [
        callEdge(CALLER, HELPER),
        { ...callEdge(CALLER, HELPER), direction: "inbound", effect: "db.write" },
      ],
    ],
    ["a resolved call with no call edge", 14, [callerResolvingTo(HELPER), makeSymbol(HELPER)], []],
    [
      "a call edge that no resolved call backs",
      14,
      [makeSymbol(CALLER), makeSymbol(HELPER)],
      [callEdge(CALLER, HELPER)],
    ],
  ])("flags %s under invariant %i", (_what, invariant, symbols, dependencies) => {
    const violations = checkIRIntegrity(makeIR({ symbols, dependencies }))
    expect(violations.filter((v) => v.invariant === invariant)).toHaveLength(1)
  })
})

describe("checkIRIntegrity — requests and routes", () => {
  const CLIENT = "ts:web/form.ts#submit"
  const SERVER = "ts:api/invoices.ts#create"
  const ROUTES = [{ protocol: "http" as const, method: "POST", path: "/api/invoices" }]

  function sender(servedBy: string[] | undefined, extra: Partial<Effect> = {}): IRSymbol {
    return makeSymbol(CLIENT, {
      effects: [
        effect({
          id: "network.http",
          target: "fetch",
          plugin: "effects-fetch",
          line: 4,
          request: {
            protocol: "http",
            method: "POST",
            path: "/api/invoices",
            ...(servedBy === undefined ? {} : { servedBy: servedBy.map(symbolId) }),
          },
          ...extra,
        }),
      ],
    })
  }

  const httpEdge = (effectId = "network.http"): Dependency =>
    dependency({ from: CLIENT, to: SERVER, via: "http", direction: "outbound", effect: effectId })

  it("accepts a request, the route that serves it, and the one edge they draw", () => {
    const ir = makeIR({
      symbols: [makeSymbol(SERVER, { routes: ROUTES }), sender([SERVER])],
      dependencies: [httpEdge()],
    })
    expect(checkIRIntegrity(ir)).toEqual([])
  })

  it.each<[string, IRSymbol[], Dependency[]]>([
    [
      "an http edge no request draws",
      [makeSymbol(SERVER, { routes: ROUTES }), sender(undefined)],
      [httpEdge()],
    ],
    [
      "a request served with no edge",
      [makeSymbol(SERVER, { routes: ROUTES }), sender([SERVER])],
      [],
    ],
    [
      "an edge naming another effect",
      [makeSymbol(SERVER, { routes: ROUTES }), sender([SERVER])],
      [httpEdge("db.write")],
    ],
    ["a server with no routes", [makeSymbol(SERVER), sender([SERVER])], [httpEdge()]],
    [
      "a request served by its sender",
      [sender([CLIENT])],
      [dependency({ from: CLIENT, to: CLIENT, via: "http", effect: "network.http" })],
    ],
    [
      "a server no Symbol is",
      [sender(["ts:api/gone.ts#x"])],
      [dependency({ from: CLIENT, to: "ts:api/gone.ts#x", via: "http", effect: "network.http" })],
    ],
    ["an empty servedBy", [sender([])], []],
    [
      "a servedBy out of order",
      [
        makeSymbol(SERVER, { routes: ROUTES }),
        makeSymbol("ts:api/a.ts#a", { routes: ROUTES }),
        sender([SERVER, "ts:api/a.ts#a"]),
      ],
      [
        httpEdge(),
        dependency({ from: CLIENT, to: "ts:api/a.ts#a", via: "http", effect: "network.http" }),
      ],
    ],
    ["empty routes", [makeSymbol(SERVER, { routes: [] })], []],
    [
      "routes on a dropped Symbol",
      [makeSymbol(SERVER, { routes: ROUTES, dropped: true, dropReason: "test" })],
      [],
    ],
  ])("flags %s as a fault of requests and routes", (_what, symbols, dependencies) => {
    const violations = checkIRIntegrity(makeIR({ symbols, dependencies }))
    expect(violations.filter((v) => v.invariant === 26)).toHaveLength(1)
  })
})
