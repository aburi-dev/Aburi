import { importEdge, makeCall, makeCtx, reexportEdge } from "@aburi/test-support"
import type { CallCandidate, ImportEdge } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifyFetchCall } from "../src/index"

const globalCall = (overrides: Partial<CallCandidate> = {}): CallCandidate =>
  makeCall({ target: "fetch", unboundHead: true, ...overrides })

const derivedBy = (call: CallCandidate, imports: ImportEdge[] = []): string | undefined =>
  classifyFetchCall(call, makeCtx({ imports }))?.derivedBy

describe("classifyFetchCall — which calls are fetch", () => {
  it.each([
    ["the global fetch", globalCall()],
    ["fetch read off globalThis", makeCall({ target: "globalThis.fetch", unboundHead: true })],
    ["fetch read off window", makeCall({ target: "window.fetch", unboundHead: true })],
    ["fetch read off self", makeCall({ target: "self.fetch", unboundHead: true })],
  ])("classifies %s as network.http at high", (_, call) => {
    expect(classifyFetchCall(call, makeCtx())).toMatchObject({
      effectId: "network.http",
      confidence: "high",
    })
  })

  it.each<[string, string, ImportEdge]>([
    ["undici's fetch", "fetch", importEdge({ source: "undici", symbols: ["fetch"] })],
    [
      "undici's fetch under an alias",
      "httpFetch",
      importEdge({ source: "undici", symbols: ["fetch as httpFetch"] }),
    ],
    ["undici's request", "request", importEdge({ source: "undici", symbols: ["request"] })],
    [
      "a member of undici's namespace",
      "undici.request",
      importEdge({ source: "undici", symbols: "*", namespaceBinding: "undici" }),
    ],
    [
      "node-fetch's default export",
      "nodeFetch",
      importEdge({ source: "node-fetch", symbols: ["default as nodeFetch"] }),
    ],
    [
      "cross-fetch's named export",
      "fetch",
      importEdge({ source: "cross-fetch", symbols: ["fetch"] }),
    ],
    [
      "undici's fetch passed on by a workspace barrel",
      "fetch",
      importEdge({ source: "./http", symbols: ["fetch"], origins: new Map([["fetch", "undici"]]) }),
    ],
  ])("classifies %s", (_, target, edge) => {
    expect(classifyFetchCall(makeCall({ target }), makeCtx({ imports: [edge] }))).toMatchObject({
      effectId: "network.http",
      confidence: "high",
    })
  })

  it.each<[string, CallCandidate, ImportEdge[]]>([
    ["a fetch a scope declares", makeCall({ target: "fetch", localHead: true }), []],
    [
      "a parameter named like undici's fetch the module imports",
      makeCall({ target: "fetch", localHead: true }),
      [importEdge({ source: "undici", symbols: ["fetch"] })],
    ],
    ["a fetch the module declares", makeCall({ target: "fetch" }), []],
    [
      "a member named fetch of anything else",
      makeCall({ target: "api.fetch", unboundHead: true }),
      [],
    ],
    ["a method named fetch", makeCall({ target: "this.fetch" }), []],
    ["a global named like a client", makeCall({ target: "request", unboundHead: true }), []],
    ["a construction", globalCall({ inNew: true }), []],
    [
      "another export of undici",
      makeCall({ target: "Agent" }),
      [importEdge({ source: "undici", symbols: ["Agent"] })],
    ],
    [
      "a member of a fetch function",
      makeCall({ target: "fetch.bind" }),
      [importEdge({ source: "undici", symbols: ["fetch"] })],
    ],
    [
      "a fetch from another package",
      makeCall({ target: "fetch" }),
      [importEdge({ source: "ky", symbols: ["default as fetch"] })],
    ],
    [
      "a fetch a workspace module declares",
      makeCall({ target: "fetch" }),
      [importEdge({ source: "./http", symbols: ["fetch"] })],
    ],
    [
      "a namespace's member other than a client",
      makeCall({ target: "undici.Agent" }),
      [importEdge({ source: "undici", symbols: "*", namespaceBinding: "undici" })],
    ],
    [
      "a re-export of another package's fetch",
      makeCall({ target: "fetch" }),
      [reexportEdge("ky", "default as fetch")],
    ],
  ])("leaves %s alone", (_, call, imports) => {
    expect(classifyFetchCall(call, makeCtx({ imports }))).toBeNull()
  })
})

describe("classifyFetchCall — the request's method and URL", () => {
  it.each<[string, Partial<CallCandidate>, string]>([
    [
      "a literal URL, GET by default",
      { argumentCount: 1, literalArgs: ["https://api.example.com/v1/charges"] },
      "GET:https://api.example.com/v1/charges",
    ],
    [
      "a template's text, each substitution a *",
      { argumentCount: 1, literalArgs: [null], templateArgs: [["/api/invoices/", "/items"]] },
      "GET:/api/invoices/*/items",
    ],
    [
      "the method an init states, upper-cased",
      {
        argumentCount: 2,
        literalArgs: ["/api/invoices", null],
        objectArgs: [null, { method: "post", body: null }],
      },
      "POST:/api/invoices",
    ],
    [
      "GET for an init that states no method",
      { argumentCount: 2, literalArgs: ["/a", null], objectArgs: [null, { cache: "no-store" }] },
      "GET:/a",
    ],
    [
      "no method for an init's method that is not a literal",
      { argumentCount: 2, literalArgs: ["/a", null], objectArgs: [null, { method: null }] },
      "*:/a",
    ],
    [
      "no method for an init that is not an object literal",
      { argumentCount: 2, literalArgs: ["/a", null] },
      "*:/a",
    ],
    [
      "no URL, and no method, for a first argument that may be a Request",
      { argumentCount: 1, literalArgs: [null] },
      "*:*",
    ],
    [
      "the method an init states over a Request",
      { argumentCount: 2, literalArgs: [null, null], objectArgs: [null, { method: "DELETE" }] },
      "DELETE:*",
    ],
  ])("reads %s", (_, overrides, request) => {
    expect(derivedBy(globalCall(overrides))).toBe(`effects-plugin:fetch:${request}`)
  })

  it("reads undici's request as GET by default, whatever its URL", () => {
    const call = makeCall({ target: "request", argumentCount: 1, literalArgs: [null] })
    expect(derivedBy(call, [importEdge({ source: "undici", symbols: ["request"] })])).toBe(
      "effects-plugin:fetch:GET:*",
    )
  })

  it("cuts a URL longer than a rule's text at the same length", () => {
    const url = `data:text/plain;base64,${"A".repeat(200)}`
    expect(derivedBy(globalCall({ argumentCount: 1, literalArgs: [url] }))).toBe(
      `effects-plugin:fetch:GET:${url.slice(0, 120)}...`,
    )
  })
})
