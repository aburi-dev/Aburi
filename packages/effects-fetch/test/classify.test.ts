import { PluginInputError } from "@aburi/plugin-registry/plugin-input"
import {
  httpRequestClassification,
  importEdge,
  makeCall,
  makeCtx,
  makeOwner,
} from "@aburi/test-support"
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

  const handed = (target: string, key?: string, index = 0): CallCandidate =>
    makeCall({
      target,
      localHead: true,
      headParameter: { index, ...(key === undefined ? {} : { key }) },
    })
  const inSvelteKit = (role: string | null) =>
    makeCtx({ owner: makeOwner({ extKind: role === null ? null : `framework:sveltekit:${role}` }) })

  it.each([
    "page-load",
    "layout-load",
    "page-server-load",
    "layout-server-load",
    "endpoint",
    "action",
    "handle-fetch",
  ])("classifies the fetch SvelteKit hands a %s", (role) => {
    for (const call of [handed("fetch", "fetch"), handed("send", "fetch"), handed("event.fetch")]) {
      expect(classifyFetchCall(call, inSvelteKit(role))).toMatchObject({
        effectId: "network.http",
        confidence: "high",
      })
    }
  })

  it.each(["handle", "handle-fetch", "handle-error"])(
    "classifies the fetch of the event SvelteKit hands a %s",
    (role) => {
      const ctx = inSvelteKit(role)
      expect(classifyFetchCall(handed("event.fetch", "event"), ctx)).not.toBeNull()
      expect(classifyFetchCall(handed("input.event.fetch"), ctx)).not.toBeNull()
    },
  )

  it.each<[string, string | null, CallCandidate]>([
    ["a fetch parameter outside SvelteKit", null, handed("fetch", "fetch")],
    ["a fetch handed to a hook that gets an event", "handle", handed("fetch", "fetch")],
    ["another member of the event", "endpoint", handed("event.cookies.fetch")],
    ["a member of the fetch", "page-load", handed("fetch.bind", "fetch")],
    ["another property of the event", "page-load", handed("fetch", "parent")],
    ["a second parameter", "endpoint", handed("fetch", "fetch", 1)],
    ["a local of the function", "page-load", makeCall({ target: "fetch", localHead: true })],
  ])("returns null for %s", (_, role, call) => {
    expect(classifyFetchCall(call, inSvelteKit(role))).toBeNull()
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
      [importEdge({ source: "make-fetch-happen", symbols: ["default as fetch"] })],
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
    [
      "the method an init states past what it spreads",
      {
        argumentCount: 2,
        literalArgs: ["/a", null],
        openObjectArgs: [null, { members: { method: "delete" }, settled: ["method"] }],
      },
      "DELETE:/a",
    ],
    [
      "no method where what an init spreads may replace the one it states",
      {
        argumentCount: 2,
        literalArgs: ["/a", null],
        openObjectArgs: [null, { members: { method: "delete" }, settled: [] }],
      },
      "*:/a",
    ],
  ])("reads fetch's %s", (_, overrides, request) => {
    expect(classifyFetchCall(globalCall(overrides), makeCtx())).toMatchObject(
      httpRequestClassification("effects-plugin:fetch", request),
    )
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
      "GET for a lone URL a template spells",
      { argumentCount: 1, literalArgs: [null], templateArgs: [["http://", "/users/", ""]] },
      "GET:http://*/users/*",
    ],
    [
      "nothing for a lone argument that may be options",
      { argumentCount: 1, literalArgs: [null] },
      "*:*",
    ],
  ])("reads undici's request's %s", (_, overrides, request) => {
    const call = makeCall({ target: "request", ...overrides })
    expect(classifyFetchCall(call, makeCtx({ imports: [UNDICI_REQUEST] }))).toMatchObject(
      httpRequestClassification("effects-plugin:fetch", request),
    )
  })

  const authorized = { members: { headers: { members: { Authorization: null } }, body: null } }

  it.each<[string, string, Partial<CallCandidate>, string[]]>([
    [
      "fetch's options, its method and body aside",
      "fetch",
      {
        argumentCount: 2,
        literalArgs: ["/a", null],
        outlineArgs: [
          null,
          { members: { ...authorized.members, method: null, credentials: null } },
        ],
      },
      ["credentials", "headers.authorization"],
    ],
    [
      "options the source does not spell",
      "fetch",
      { argumentCount: 2, literalArgs: ["/a", null] },
      ["*"],
    ],
    ["a request handed no options", "fetch", { argumentCount: 1, literalArgs: ["/a"] }, []],
    [
      "undici's options",
      "request",
      {
        argumentCount: 2,
        literalArgs: ["/a", null],
        objectArgs: [null, { headers: null, body: null }],
        outlineArgs: [null, authorized],
      },
      ["headers.authorization"],
    ],
    [
      "undici's lone options object",
      "request",
      {
        argumentCount: 1,
        literalArgs: [null],
        objectArgs: [{ headers: null, body: null }],
        outlineArgs: [authorized],
      },
      ["headers.authorization"],
    ],
    [
      "undici's lone options object, a spread in it",
      "request",
      {
        argumentCount: 1,
        literalArgs: [null],
        outlineArgs: [{ members: authorized.members, open: 1 }],
      },
      ["*", "headers.authorization"],
    ],
    [
      "a lone argument that may be the URL",
      "request",
      { argumentCount: 1, literalArgs: [null] },
      [],
    ],
  ])("reads the clauses of %s", (_label, target, overrides, clauses) => {
    const call = target === "request" ? makeCall({ target, ...overrides }) : globalCall(overrides)
    const answer = classifyFetchCall(call, makeCtx({ imports: [UNDICI_REQUEST] }))
    expect([...(answer?.clauses ?? [])].sort()).toEqual(clauses)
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

  it("cuts a long URL in the evidence once a template's pieces are joined, and hands it whole to the matcher", () => {
    const call = globalCall({
      argumentCount: 1,
      literalArgs: [null],
      templateArgs: [["a".repeat(118), "b".repeat(10)]],
    })
    const classified = classifyFetchCall(call, makeCtx({ imports: [] }))
    expect(classified?.derivedBy).toBe(`effects-plugin:fetch:GET:${"a".repeat(118)}*b...`)
    expect(classified?.request).toEqual({
      protocol: "http",
      method: "GET",
      url: `${"a".repeat(118)}*${"b".repeat(10)}`,
    })
  })
})
