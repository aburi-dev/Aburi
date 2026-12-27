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
      "a reference passed that names no Symbol",
      14,
      [
        makeSymbol("ts:src/a.ts#foo", {
          calls: [{ target: "save", line: 3, resolved: null, passed: true }],
        }),
      ],
      [],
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
  const LOOSE = "ts:api/fallback.ts#any"
  const TWIN = "ts:api/a.ts#a"
  const ROUTES = [{ protocol: "http" as const, method: "POST", path: "/api/invoices" }]

  function sender(
    servedBy: string[] | undefined,
    extra: Partial<Effect> = {},
    id: string = CLIENT,
  ): IRSymbol {
    return makeSymbol(id, {
      effects: [
        effect({
          id: "network.http",
          target: "fetch",
          plugin: "effects-fetch",
          ...(extra.propagated === true ? {} : { line: 4 }),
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

  const httpEdge = (to = SERVER, effectId = "network.http", from = CLIENT): Dependency =>
    dependency({ from, to, via: "http", direction: "outbound", effect: effectId })
  const served = (id = SERVER, routes = ROUTES, extra: Partial<IRSymbol> = {}) =>
    makeSymbol(id, { routes, ...extra })

  it.each<[string, IRSymbol[], Dependency[]]>([
    [
      "a request, the route that serves it, and the one edge they draw",
      [served(), sender([SERVER])],
      [httpEdge()],
    ],
    ["routes and requests that would match, with matching off", [served(), sender(undefined)], []],
    [
      "a request a test file sends, served by a test file's route",
      [served(SERVER, ROUTES, { inTestFile: true }), { ...sender([SERVER]), inTestFile: true }],
      [httpEdge()],
    ],
    [
      "a catch-all listed beside the route it also matches, as an earlier version did",
      [
        served(LOOSE, [{ protocol: "http", method: "POST", path: "/api/invoices/{slug...}" }]),
        served(),
        sender([LOOSE, SERVER]),
      ],
      [httpEdge(LOOSE), httpEdge()],
    ],
  ])("accepts %s", (_what, symbols, dependencies) => {
    expect(checkIRIntegrity(makeIR({ symbols, dependencies }))).toEqual([])
  })

  it.each<[string, IRSymbol[], Dependency[], string]>([
    [
      "an http edge no request draws",
      [served(), sender(undefined)],
      [httpEdge()],
      "no request of its from Symbol lists its to Symbol as serving it",
    ],
    [
      "a request served with no edge",
      [served(), sender([SERVER])],
      [],
      "a request of its from Symbol lists its to Symbol as serving it, but the Dependency is missing",
    ],
    [
      "an edge naming another effect",
      [served(), sender([SERVER])],
      [httpEdge(SERVER, "db.write")],
      'expected direction "outbound" and effect "network.http", the least effect among the requests it is drawn for',
    ],
    [
      "a server with no routes",
      [makeSymbol(SERVER), sender([SERVER])],
      [httpEdge()],
      `request.servedBy names a Symbol that serves no route: ${SERVER}`,
    ],
    [
      "a server whose routes the request does not match",
      [
        served(SERVER, [{ protocol: "http", method: "GET", path: "/api/invoices" }]),
        sender([SERVER]),
      ],
      [httpEdge()],
      `request.servedBy names a Symbol that serves no route the request matches: ${SERVER}`,
    ],
    [
      "a server in a test file, for a request outside them",
      [served(SERVER, ROUTES, { inTestFile: true }), sender([SERVER])],
      [httpEdge()],
      `request.servedBy names a Symbol that is test code, whose routes serve only requests test code sends: ${SERVER}`,
    ],
    [
      "a server its language marks as test code, for a request outside it",
      [served(SERVER, ROUTES, { testCode: true }), sender([SERVER])],
      [httpEdge()],
      `request.servedBy names a Symbol that is test code, whose routes serve only requests test code sends: ${SERVER}`,
    ],
    [
      "a server less specific than another it is listed with",
      [
        served(),
        served(LOOSE, [{ protocol: "http", method: "POST", path: "/api/{rest...}" }]),
        sender([LOOSE, SERVER]),
      ],
      [httpEdge(), httpEdge(LOOSE)],
      `request.servedBy names a Symbol whose routes match the request less closely than another's: ${LOOSE}`,
    ],
    [
      "a request leaving out a server as specific as the one it lists",
      [served(), served(TWIN), sender([SERVER])],
      [httpEdge()],
      `request.servedBy leaves out a Symbol serving a route the request matches most closely: ${TWIN}`,
    ],
    [
      "a request listing no server, in a Document whose other requests list theirs",
      [served(), sender([SERVER]), sender(undefined, {}, "ts:web/other.ts#send")],
      [httpEdge()],
      `request.servedBy leaves out a Symbol serving a route the request matches most closely: ${SERVER}`,
    ],
    [
      "a request served by its sender",
      [{ ...sender([CLIENT]), routes: ROUTES }],
      [httpEdge(CLIENT)],
      `request.servedBy names the Symbol that sends it: ${CLIENT}`,
    ],
    [
      "a server no Symbol is",
      [sender(["ts:api/gone.ts#x"])],
      [httpEdge("ts:api/gone.ts#x")],
      "request.servedBy names no Symbol in the Document: ts:api/gone.ts#x",
    ],
    [
      "a dropped server",
      [makeSymbol(SERVER, { dropped: true, dropReason: "test" }), sender([SERVER])],
      [httpEdge()],
      `request.servedBy names a dropped Symbol: ${SERVER}`,
    ],
    [
      "an empty servedBy",
      [sender([])],
      [],
      "request.servedBy is empty; a request nothing serves carries none",
    ],
    [
      "a servedBy out of order",
      [served(), served(TWIN), sender([SERVER, TWIN])],
      [httpEdge(), httpEdge(TWIN)],
      `request.servedBy is not ascending and unique at "${TWIN}"`,
    ],
    [
      "a propagated effect carrying a request",
      [sender(undefined, { propagated: true })],
      [],
      "a propagated effect carries a request; a request is matched where it is sent",
    ],
    [
      "a dropped Symbol's request listing its servers",
      [
        served(),
        { ...sender([SERVER]), dropped: true, dropReason: "test" },
        sender([SERVER], {}, "ts:web/other.ts#send"),
      ],
      [httpEdge(SERVER, "network.http", "ts:web/other.ts#send")],
      "a dropped Symbol's request lists what serves it",
    ],
    [
      "empty routes",
      [served(SERVER, [])],
      [],
      "routes is empty; a Symbol that serves no endpoint carries none",
    ],
    [
      "routes on a dropped Symbol",
      [served(SERVER, ROUTES, { dropped: true, dropReason: "test" })],
      [],
      "a dropped Symbol carries routes; it serves none",
    ],
    [
      "unplacedRoutes on a dropped Symbol",
      [makeSymbol(SERVER, { dropped: true, dropReason: "test", unplacedRoutes: true })],
      [],
      "a dropped Symbol carries unplacedRoutes; it serves no endpoint",
    ],
  ])("flags %s", (_what, symbols, dependencies, message) => {
    const violations = checkIRIntegrity(makeIR({ symbols, dependencies }))
    expect(violations.filter((v) => v.invariant === 26).map((v) => v.message)).toEqual([message])
  })
})
