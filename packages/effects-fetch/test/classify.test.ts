import { PluginInputError } from "@aburi/plugin-registry/plugin-input"
import { importEdge, makeCall, makeCtx } from "@aburi/test-support"
import type { CallCandidate, ImportEdge } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifyFetchCall } from "../src/index"

const globalCall = (overrides: Partial<CallCandidate> = {}): CallCandidate =>
  makeCall({ target: "fetch", unboundHead: true, ...overrides })

const UNDICI_REQUEST = importEdge({ source: "undici", symbols: ["request"] })

const derivedBy = (call: CallCandidate, imports: ImportEdge[] = []): string | undefined =>
  classifyFetchCall(call, makeCtx({ imports }))?.derivedBy

/** An edge a workspace barrel `./http` hands on, as the scan sets it for an effect plugin. */
const throughBarrel = (
  symbols: string[],
  origins: [string, string][],
  originNames: [string, string][] = [],
): ImportEdge =>
  importEdge({
    source: "./http",
    symbols,
    origins: new Map(origins),
    ...(originNames.length === 0 ? {} : { originNames: new Map(originNames) }),
  })

describe("classifyFetchCall — which calls are fetch", () => {
  it.each<[string, CallCandidate, ImportEdge[]]>([
    ["the global fetch", globalCall(), []],
    ...["globalThis", "window", "self", "global"].map((name): [string, CallCandidate, []] => [
      `fetch read off ${name}`,
      makeCall({ target: `${name}.fetch`, unboundHead: true }),
      [],
    ]),
    [
      "undici's fetch",
      makeCall({ target: "fetch" }),
      [importEdge({ source: "undici", symbols: ["fetch"] })],
    ],
    [
      "undici's fetch under an alias",
      makeCall({ target: "httpFetch" }),
      [importEdge({ source: "undici", symbols: ["fetch as httpFetch"] })],
    ],
    ["undici's request", makeCall({ target: "request" }), [UNDICI_REQUEST]],
    [
      "a member of undici's namespace",
      makeCall({ target: "undici.request" }),
      [importEdge({ source: "undici", symbols: "*", namespaceBinding: "undici" })],
    ],
    [
      "a member of undici's default export, which is its module.exports",
      makeCall({ target: "undici.request" }),
      [importEdge({ source: "undici", symbols: ["default as undici"] })],
    ],
    [
      "node-fetch's default export",
      makeCall({ target: "nodeFetch" }),
      [importEdge({ source: "node-fetch", symbols: ["default as nodeFetch"] })],
    ],
    [
      "node-fetch bound whole by require, which calls its default export",
      makeCall({ target: "fetch" }),
      [importEdge({ source: "node-fetch", symbols: "*", namespaceBinding: "fetch" })],
    ],
    [
      "cross-fetch bound whole by require",
      makeCall({ target: "fetch" }),
      [importEdge({ source: "cross-fetch", symbols: "*", namespaceBinding: "fetch" })],
    ],
    [
      "cross-fetch's named export",
      makeCall({ target: "fetch" }),
      [importEdge({ source: "cross-fetch", symbols: ["fetch"] })],
    ],
    [
      "undici's fetch passed on by a workspace barrel",
      makeCall({ target: "fetch" }),
      [throughBarrel(["fetch"], [["fetch", "undici"]])],
    ],
    [
      "node-fetch's default export a barrel passes on as fetch",
      makeCall({ target: "fetch" }),
      [throughBarrel(["fetch"], [["fetch", "node-fetch"]], [["fetch", "default"]])],
    ],
    [
      "a member of undici as a barrel re-exports it whole",
      makeCall({ target: "http.fetch" }),
      [throughBarrel(["http"], [["http", "undici"]], [["http", "*"]])],
    ],
  ])("classifies %s as network.http at high", (_, call, imports) => {
    expect(classifyFetchCall(call, makeCtx({ imports }))).toMatchObject({
      effectId: "network.http",
      confidence: "high",
    })
  })

  it.each<[string, CallCandidate, ImportEdge[]]>([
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
      "undici bound whole and called, which is no function",
      makeCall({ target: "undici" }),
      [importEdge({ source: "undici", symbols: "*", namespaceBinding: "undici" })],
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
  ])("leaves %s alone", (_, call, imports) => {
    expect(classifyFetchCall(call, makeCtx({ imports }))).toBeNull()
  })

  it("refuses a target with an empty segment", () => {
    expect(() => classifyFetchCall(makeCall({ target: "globalThis..fetch" }), makeCtx())).toThrow(
      PluginInputError,
    )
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
      "a template's text, each run of substitutions one *",
      { argumentCount: 1, literalArgs: [null], templateArgs: [["/api/", "", "/items/", ""]] },
      "GET:/api/*/items/*",
    ],
    [
      "a method the Fetch API normalizes, upper-cased",
      {
        argumentCount: 2,
        literalArgs: ["/api/invoices", null],
        objectArgs: [null, { method: "post", body: null }],
      },
      "POST:/api/invoices",
    ],
    [
      "any other method as written",
      { argumentCount: 2, literalArgs: ["/a", null], objectArgs: [null, { method: "patch" }] },
      "patch:/a",
    ],
    [
      "GET for an init that states no method",
      { argumentCount: 2, literalArgs: ["/a", null], objectArgs: [null, { cache: "no-store" }] },
      "GET:/a",
    ],
    [
      "no method for an init's method that is not text",
      { argumentCount: 2, literalArgs: ["/a", null], objectArgs: [null, { method: null }] },
      "*:/a",
    ],
    [
      "no method for an empty method",
      { argumentCount: 2, literalArgs: ["/a", null], objectArgs: [null, { method: "" }] },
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
      "no method for an init that states none beside a first argument that may be a Request",
      { argumentCount: 2, literalArgs: [null, null], objectArgs: [null, { body: null }] },
      "*:*",
    ],
    [
      "the method an init states over a Request",
      { argumentCount: 2, literalArgs: [null, null], objectArgs: [null, { method: "DELETE" }] },
      "DELETE:*",
    ],
  ])("reads fetch's %s", (_, overrides, request) => {
    expect(derivedBy(globalCall(overrides))).toBe(`effects-plugin:fetch:${request}`)
  })

  it.each<[string, Partial<CallCandidate>, string]>([
    ["a URL alone as GET", { argumentCount: 1, literalArgs: ["/feed"] }, "GET:/feed"],
    [
      "GET for options that state neither a method nor a body",
      { argumentCount: 2, literalArgs: ["/feed", null], objectArgs: [null, { headers: null }] },
      "GET:/feed",
    ],
    [
      "PUT for options with a body and no method",
      { argumentCount: 2, literalArgs: ["/feed", null], objectArgs: [null, { body: null }] },
      "PUT:/feed",
    ],
    [
      "the method options state, as written",
      {
        argumentCount: 2,
        literalArgs: ["/feed", null],
        objectArgs: [null, { method: "post", body: null }],
      },
      "post:/feed",
    ],
    [
      "no method for options that are not an object literal",
      { argumentCount: 2, literalArgs: ["/feed", null] },
      "*:/feed",
    ],
    [
      "no URL for options whose path replaces the URL's",
      {
        argumentCount: 2,
        literalArgs: ["https://example.com/base", null],
        objectArgs: [null, { path: "/feed" }],
      },
      "GET:*",
    ],
    [
      "a lone options object, its origin and path the URL",
      {
        argumentCount: 1,
        literalArgs: [null],
        objectArgs: [{ origin: "https://example.com", path: "feed", method: "POST" }],
      },
      "POST:https://example.com/feed",
    ],
    [
      "no URL for a lone options object that names no path",
      { argumentCount: 1, literalArgs: [null], objectArgs: [{ origin: null }] },
      "GET:*",
    ],
    [
      "nothing for a lone argument that may be options",
      { argumentCount: 1, literalArgs: [null] },
      "*:*",
    ],
  ])("reads undici's request's %s", (_, overrides, request) => {
    const call = makeCall({ target: "request", ...overrides })
    expect(derivedBy(call, [UNDICI_REQUEST])).toBe(`effects-plugin:fetch:${request}`)
  })

  it("reads a function a barrel renames as the function the package exports", () => {
    const call = makeCall({
      target: "fetch",
      argumentCount: 2,
      literalArgs: ["/feed", null],
      objectArgs: [null, { body: null }],
    })
    const renamed = throughBarrel(["fetch"], [["fetch", "undici"]], [["fetch", "request"]])
    expect(derivedBy(call, [renamed])).toBe("effects-plugin:fetch:PUT:/feed")
  })

  const astral = "😀"
  const ascii = (length: number): string => "a".repeat(length)

  it.each<[string, Partial<CallCandidate>, string]>([
    ["exactly 120 code points, whole", { literalArgs: [ascii(120)] }, ascii(120)],
    ["121 code points, cut after 120", { literalArgs: [ascii(121)] }, `${ascii(120)}...`],
    [
      "an astral character straddling the cut, kept whole",
      { literalArgs: [`${ascii(119)}${astral}${astral}`] },
      `${ascii(119)}${astral}...`,
    ],
    [
      "a long template, cut once its pieces are joined",
      { literalArgs: [null], templateArgs: [[ascii(118), ascii(10)]] },
      `${ascii(118)}*${ascii(1)}...`,
    ],
    [
      "a URL spread over lines, its whitespace one space",
      { literalArgs: [null], templateArgs: [["/api/\r\n    ", "/items"]] },
      "/api/ */items",
    ],
  ])("cuts %s", (_, overrides, url) => {
    expect(derivedBy(globalCall({ argumentCount: 1, ...overrides }))).toBe(
      `effects-plugin:fetch:GET:${url}`,
    )
  })
})
