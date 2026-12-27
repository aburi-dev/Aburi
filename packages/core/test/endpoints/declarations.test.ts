import { describe, expect, it } from "vitest"
import {
  describeDeclared,
  writtenRequest,
  writtenRouteDeclaration,
} from "../../src/endpoints/declarations"

describe("writtenRouteDeclaration", () => {
  it.each([
    [
      "an HTTP endpoint, its path in its one spelling",
      { kind: "endpoint", protocol: "http", method: "GET", path: "/api//users/" },
      { kind: "endpoint", protocol: "http", method: "GET", path: "/api/users" },
    ],
    [
      "one that answers what no other handler does",
      { kind: "endpoint", protocol: "http", method: "*", path: "/x", fallback: true },
      { kind: "endpoint", protocol: "http", method: "*", path: "/x", fallback: true },
    ],
    [
      "one that is no fallback",
      { kind: "endpoint", protocol: "http", method: "*", path: "/x", fallback: false },
      { kind: "endpoint", protocol: "http", method: "*", path: "/x" },
    ],
    [
      "one registered on a name",
      { kind: "endpoint", protocol: "http", method: "*", path: "/x", on: "router" },
      { kind: "endpoint", protocol: "http", method: "*", path: "/x", on: "router" },
    ],
    [
      "a mount, its name trimmed",
      { kind: "mount", protocol: "http", path: "/api", name: " users ", on: "app" },
      { kind: "mount", protocol: "http", path: "/api", name: "users", on: "app" },
    ],
    [
      "a mount under a prefix the file does not say",
      { kind: "mount", protocol: "http", path: "*/", name: "users" },
      { kind: "mount", protocol: "http", path: "*/", name: "users" },
    ],
    [
      "a root scope",
      { kind: "scope", protocol: "http", on: "app", root: true },
      { kind: "scope", protocol: "http", on: "app", root: true },
    ],
    [
      "a scope that is no root",
      { kind: "scope", protocol: "trpc", root: false },
      { kind: "scope", protocol: "trpc" },
    ],
    [
      "a scope served at paths it says, each in its one spelling",
      { kind: "scope", protocol: "http", at: ["*/cats/", "/"] },
      { kind: "scope", protocol: "http", at: ["*/cats", "/"] },
    ],
    [
      "an endpoint of a class's member",
      { kind: "endpoint", protocol: "http", method: "GET", path: "/{id}", member: true },
      { kind: "endpoint", protocol: "http", method: "GET", path: "/{id}", member: true },
    ],
    [
      "an endpoint that is no member's, on a name",
      { kind: "endpoint", protocol: "http", method: "GET", path: "/x", on: "app", member: false },
      { kind: "endpoint", protocol: "http", method: "GET", path: "/x", on: "app" },
    ],
    [
      "a mount of a module loaded in place, whole",
      { kind: "mount", protocol: "http", path: "/users", name: "", module: "./users" },
      { kind: "mount", protocol: "http", path: "/users", name: "", module: "./users" },
    ],
    [
      "an endpoint registered with what answers it, its name trimmed",
      {
        kind: "endpoint",
        protocol: "http",
        method: "GET",
        path: "/x",
        on: "app",
        handler: " views.show ",
      },
      {
        kind: "endpoint",
        protocol: "http",
        method: "GET",
        path: "/x",
        on: "app",
        handler: "views.show",
      },
    ],
    [
      "a handler and a mount read off values the Symbol holds, without what names no receiver",
      {
        kind: "endpoint",
        protocol: "http",
        method: "GET",
        path: "/x",
        handler: "users.show",
        receiverType: " ",
        receiverCall: { target: "Cafe\u0301.create", line: 3 },
      },
      {
        kind: "endpoint",
        protocol: "http",
        method: "GET",
        path: "/x",
        handler: "users.show",
        receiverCall: { target: "Caf\u00e9.create", line: 3 },
      },
    ],
    [
      "a mount of a member of a value the Symbol holds",
      {
        kind: "mount",
        protocol: "http",
        path: "/users",
        name: "users.register",
        receiverType: "Users",
        receiverCall: { target: "", line: 3 },
      },
      {
        kind: "mount",
        protocol: "http",
        path: "/users",
        name: "users.register",
        receiverType: "Users",
      },
    ],
    [
      "a scope under a prefix of its own, in its one spelling",
      { kind: "scope", protocol: "http", prefix: "/users/" },
      { kind: "scope", protocol: "http", prefix: "/users" },
    ],
    [
      "a mount whose path stands in for the scope's prefix",
      { kind: "mount", protocol: "http", path: "/v2", name: "users", replacesPrefix: true },
      { kind: "mount", protocol: "http", path: "/v2", name: "users", replacesPrefix: true },
    ],
    [
      "one whose path does not",
      { kind: "mount", protocol: "http", path: "/v2", name: "users", replacesPrefix: false },
      { kind: "mount", protocol: "http", path: "/v2", name: "users" },
    ],
    [
      "a tRPC procedure",
      { kind: "endpoint", protocol: "trpc", method: "query", path: "post.byId" },
      { kind: "endpoint", protocol: "trpc", method: "query", path: "post.byId" },
    ],
    [
      "a procedure that is its own path",
      { kind: "endpoint", protocol: "trpc", method: "mutation", path: "" },
      { kind: "endpoint", protocol: "trpc", method: "mutation", path: "" },
    ],
    [
      "a path in NFC",
      { kind: "endpoint", protocol: "http", method: "GET", path: "/café" },
      { kind: "endpoint", protocol: "http", method: "GET", path: "/café" },
    ],
  ])("keeps %s", (_, declared, written) => {
    expect(writtenRouteDeclaration(declared)).toEqual(written)
  })

  it.each([
    ["no record", "GET /x", "it is not an object"],
    [
      "a declaration of no kind",
      { protocol: "http", method: "GET", path: "/x" },
      "its kind is none of endpoint, mount and scope",
    ],
    [
      "an unknown protocol",
      { kind: "endpoint", protocol: "grpc", method: "GET", path: "/x" },
      "its protocol is neither http nor trpc",
    ],
    [
      "a path outside the grammar",
      { kind: "endpoint", protocol: "http", method: "GET", path: "/files/{path...}/raw" },
      "its path is outside the http route grammar",
    ],
    [
      "a tRPC path with an empty key",
      { kind: "endpoint", protocol: "trpc", method: "query", path: "a..b" },
      "its path is outside the trpc route grammar",
    ],
    [
      "a tRPC method no procedure has",
      { kind: "endpoint", protocol: "trpc", method: "GET", path: "a" },
      "its method is outside the trpc grammar",
    ],
    [
      "an HTTP method no verb spells",
      { kind: "endpoint", protocol: "http", method: "GET /", path: "/x" },
      "its method is outside the http grammar",
    ],
    [
      "a name no qualified name holds",
      { kind: "endpoint", protocol: "http", method: "GET", path: "/x", on: "a#b" },
      "its on is not a name a file binds",
    ],
    [
      "an empty mount",
      { kind: "mount", protocol: "http", path: "/x", name: " " },
      "it names nothing to mount",
    ],
    [
      "a fallback that is no boolean",
      { kind: "endpoint", protocol: "http", method: "*", path: "/x", fallback: "yes" },
      "its fallback is not a boolean",
    ],
    [
      "a mount of a module of no specifier",
      { kind: "mount", protocol: "http", path: "/x", name: "users", module: "" },
      "its module is no specifier",
    ],
    [
      "a scope at a path outside the grammar",
      { kind: "scope", protocol: "http", at: ["/ok", "cats"] },
      "its at is no list of paths in the http route grammar",
    ],
    [
      "a scope at one path in no list",
      { kind: "scope", protocol: "http", at: "/cats" },
      "its at is no list of paths in the http route grammar",
    ],
    [
      "a member that is no boolean",
      { kind: "endpoint", protocol: "http", method: "GET", path: "/x", member: "yes" },
      "its member is not a boolean",
    ],
    [
      "a member's endpoint on a name",
      { kind: "endpoint", protocol: "http", method: "GET", path: "/x", on: "app", member: true },
      "it is a member's and on a name at once",
    ],
    [
      "a handler of no name",
      { kind: "endpoint", protocol: "http", method: "GET", path: "/x", handler: " " },
      "its handler names nothing",
    ],
    [
      "a handler that is no string",
      { kind: "endpoint", protocol: "http", method: "GET", path: "/x", handler: null },
      "its handler names nothing",
    ],
    [
      "a member's endpoint with a handler",
      {
        kind: "endpoint",
        protocol: "http",
        method: "GET",
        path: "/x",
        member: true,
        handler: "show",
      },
      "it is a member's and a handler's at once",
    ],
    [
      "a tRPC procedure with a handler",
      { kind: "endpoint", protocol: "trpc", method: "query", path: "a", handler: "show" },
      "it names a handler, which no procedure is registered with",
    ],
    [
      "a prefix outside the grammar",
      { kind: "scope", protocol: "http", prefix: "users" },
      "its prefix is outside the http route grammar",
    ],
    [
      "a replacesPrefix that is no boolean",
      { kind: "mount", protocol: "http", path: "/x", name: "users", replacesPrefix: 1 },
      "its replacesPrefix is not a boolean",
    ],
    [
      "a root that is no boolean",
      { kind: "scope", protocol: "http", root: "yes" },
      "its root is not a boolean",
    ],
  ])("refuses %s", (_, declared, refused) => {
    expect(writtenRouteDeclaration(declared)).toEqual({ refused })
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
    ["a tRPC call with no path", { protocol: "trpc", method: "query", path: "" }],
  ])("asks for nothing with %s", (_, declared) => {
    expect(writtenRequest(declared)).toBeNull()
  })

  it.each([
    [
      "an HTTP request with no URL",
      { protocol: "http", method: "GET", path: "/a" },
      "its url is not a string",
    ],
    [
      "a tRPC call with a computed key",
      { protocol: "trpc", method: "query", path: "<computed>" },
      "its path is outside the trpc grammar",
    ],
    [
      "a method no verb spells",
      { protocol: "http", method: "", url: "/a" },
      "its method is outside the http grammar",
    ],
  ])("refuses %s", (_, declared, refused) => {
    expect(writtenRequest(declared)).toEqual({ refused })
  })
})

describe("describeDeclared", () => {
  it("shows a declaration's JSON, cut past 200 characters", () => {
    expect(describeDeclared({ a: 1 })).toBe('{"a":1}')
    expect(describeDeclared({ a: "x".repeat(300) })).toBe(`${`{"a":"${"x".repeat(194)}`}...`)
  })

  it("names the type of what JSON cannot show", () => {
    expect(describeDeclared(undefined)).toBe("a value of type undefined")
    expect(describeDeclared(10n)).toBe("a value of type bigint")
  })
})
