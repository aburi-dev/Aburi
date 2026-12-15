import { effect, irSchemaViolations, makeIR, makeSymbol, zeroFp } from "@aburi/test-support"
import type { EndpointRequest, Route } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { canonicalRoutePath, requestPathOf } from "../../src/endpoints/endpoint-path"

const symbol = { id: "ts:src/a.ts#a", name: "a", fingerprint: zeroFp() }

const withRoute = (route: Route) =>
  irSchemaViolations(makeIR({ symbols: [makeSymbol({ ...symbol, routes: [route] })] }))

const withRequest = (request: EndpointRequest) => {
  const sent = effect({
    id: "network.http",
    target: "fetch",
    plugin: "effects-fetch",
    line: 1,
    request,
  })
  return irSchemaViolations(makeIR({ symbols: [makeSymbol({ ...symbol, effects: [sent] })] }))
}

describe("the IR schema's endpoint grammar", () => {
  it.each([
    "/",
    "*/",
    "/api/users/{id}",
    "*/billing/{id}/posts",
    "/files/{rest...}",
    "/{...}",
    "/a:b/c",
    "/a",
    "/{x...}/b",
    "/a?b",
    "/a#b",
    "/a/*",
    "/a/../b",
    "/a/./b",
    "//a",
    "/a//b",
    "/{a}b",
    "api",
    "**/a",
  ])("accepts the HTTP route path %j exactly where the scan would write it", (path) => {
    const written = canonicalRoutePath(path) === path
    expect(withRoute({ protocol: "http", method: "GET", path }).length === 0).toBe(written)
  })

  it.each([
    "/api/invoices",
    "/api/invoices/*",
    "*/invoices",
    "/api/items*",
    "/api/{id}",
    "/a?b",
    "/a/../b",
    "/a//b",
    "invoices",
  ])("accepts the HTTP request path %j exactly where the scan would write it", (path) => {
    const written = requestPathOf(path) === path
    expect(withRequest({ protocol: "http", method: "GET", path }).length === 0).toBe(written)
  })

  it.each([
    ["post.byId", true],
    ["post", true],
    ["post..byId", false],
    [".post", false],
    ["post.<computed>", false],
  ])("checks the tRPC path %j", (path, valid) => {
    expect(withRoute({ protocol: "trpc", method: "query", path }).length === 0).toBe(valid)
  })

  it("passes over a protocol a later release may write", () => {
    expect(withRoute({ protocol: "grpc", method: "Get", path: "billing.Invoices/Get" })).toEqual([])
    expect(withRoute({ protocol: "gRPC", method: "Get", path: "x" })).not.toEqual([])
  })
})
