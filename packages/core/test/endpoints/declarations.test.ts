import { describe, expect, it } from "vitest"
import { writtenRequest, writtenRouteDeclaration } from "../../src/endpoints/declarations"

describe("writtenRouteDeclaration", () => {
  it.each([
    [
      "an HTTP endpoint, its path in its one spelling",
      { protocol: "http", method: "GET", path: "/api//users/" },
      { protocol: "http", method: "GET", path: "/api/users" },
    ],
    [
      "one registered on a name",
      { protocol: "http", method: "*", path: "/x", on: "router" },
      { protocol: "http", method: "*", path: "/x", on: "router" },
    ],
    [
      "a mount, whatever method it names",
      { protocol: "http", method: "GET", path: "/api", mount: " users " },
      { protocol: "http", method: "*", path: "/api", mount: "users" },
    ],
    [
      "a tRPC procedure",
      { protocol: "trpc", method: "query", path: "post.byId" },
      { protocol: "trpc", method: "query", path: "post.byId" },
    ],
    [
      "a procedure that is its own path",
      { protocol: "trpc", method: "mutation", path: "" },
      { protocol: "trpc", method: "mutation", path: "" },
    ],
    [
      "a path in NFC",
      { protocol: "http", method: "GET", path: "/café" },
      { protocol: "http", method: "GET", path: "/café" },
    ],
  ])("keeps %s", (_, declared, written) => {
    expect(writtenRouteDeclaration(declared)).toEqual(written)
  })

  it.each([
    ["no record", "GET /x"],
    ["an unknown protocol", { protocol: "grpc", method: "GET", path: "/x" }],
    ["a path outside the grammar", { protocol: "http", method: "GET", path: "x/{id" }],
    ["a tRPC path with an empty key", { protocol: "trpc", method: "query", path: "a..b" }],
    ["a tRPC method no procedure has", { protocol: "trpc", method: "GET", path: "a" }],
    ["an HTTP method no verb spells", { protocol: "http", method: "GET /", path: "/x" }],
    ["a name no qualified name holds", { protocol: "http", method: "GET", path: "/x", on: "a#b" }],
    ["an empty mount", { protocol: "http", method: "*", path: "/x", mount: " " }],
  ])("refuses %s", (_, declared) => {
    expect(writtenRouteDeclaration(declared)).toBeNull()
  })
})

describe("writtenRequest", () => {
  it.each([
    [
      "an HTTP request, the path its URL asks for",
      { protocol: "http", method: "POST", url: "http://localhost:3000/api/invoices?x=1" },
      { protocol: "http", method: "POST", path: "/api/invoices" },
    ],
    [
      "a tRPC call",
      { protocol: "trpc", method: "query", path: "post.byId" },
      { protocol: "trpc", method: "query", path: "post.byId" },
    ],
  ])("keeps %s", (_, declared, written) => {
    expect(writtenRequest(declared)).toEqual(written)
  })

  it.each([
    ["a URL to a named host", { protocol: "http", method: "GET", url: "https://example.com/a" }],
    ["an HTTP request with no URL", { protocol: "http", method: "GET", path: "/a" }],
    ["a tRPC call with no path", { protocol: "trpc", method: "query", path: "" }],
    ["a tRPC call with a computed key", { protocol: "trpc", method: "query", path: "<computed>" }],
    ["a method no verb spells", { protocol: "http", method: "", url: "/a" }],
  ])("asks for nothing with %s", (_, declared) => {
    expect(writtenRequest(declared)).toBeNull()
  })
})
