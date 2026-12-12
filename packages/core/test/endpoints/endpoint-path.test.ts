import { describe, expect, it } from "vitest"
import {
  canonicalRoutePath,
  joinHttpPaths,
  joinTrpcPaths,
  requestPathOf,
  trpcPathKeys,
} from "../../src/endpoints/endpoint-path"

describe("canonicalRoutePath", () => {
  it.each([
    ["/api/users", "/api/users"],
    ["/api//users/", "/api/users"],
    ["/", "/"],
    ["*/billing/{id}", "*/billing/{id}"],
    ["/files/{path...}", "/files/{path...}"],
    ["/{}/x", "/{}/x"],
  ])("spells %s as %s", (path, canonical) => {
    expect(canonicalRoutePath(path)).toBe(canonical)
  })

  it.each([
    ["api/users", "a path with no leading slash"],
    ["/files/{path...}/raw", "a rest parameter before the last segment"],
    ["/a*b", "a wildcard within a segment"],
    ["/{id", "an unclosed parameter"],
  ])("refuses %s — %s", (path) => {
    expect(canonicalRoutePath(path)).toBeNull()
  })
})

describe("joinHttpPaths", () => {
  it.each([
    ["/api", "/users/{id}", "/api/users/{id}"],
    ["", "/users", "/users"],
    ["/", "/", "/"],
    ["*/v1", "/users", "*/v1/users"],
    ["/api", "*/users", "*/users"],
  ])("serves %s under %s at %s", (prefix, path, joined) => {
    expect(joinHttpPaths(prefix, path)).toBe(joined)
  })
})

describe("tRPC paths", () => {
  it.each([
    ["", []],
    ["post", ["post"]],
    ["admin.post.byId", ["admin", "post", "byId"]],
  ])("reads %j as the keys %j", (path, keys) => {
    expect(trpcPathKeys(path)).toEqual(keys)
  })

  it.each(["post..byId", ".post", "post.<computed>"])("refuses %j", (path) => {
    expect(trpcPathKeys(path)).toBeNull()
  })

  it.each([
    ["", "post.byId", "post.byId"],
    ["admin", "", "admin"],
    ["admin", "post", "admin.post"],
  ])("joins %j and %j as %j", (prefix, path, joined) => {
    expect(joinTrpcPaths(prefix, path)).toBe(joined)
  })
})

describe("requestPathOf", () => {
  it.each([
    ["/api/invoices?draft=1", "/api/invoices"],
    ["/api/invoices#top", "/api/invoices"],
    ["/api/invoices/*", "/api/invoices/*"],
    ["*/invoices", "*/invoices"],
    ["http://*/invoices", "/invoices"],
    ["*://*/invoices", "/invoices"],
    ["http://localhost:3000/invoices", "/invoices"],
    ["http://127.0.0.1/invoices", "/invoices"],
    ["http://[::1]:8080/invoices", "/invoices"],
    ["http://user@localhost/invoices", "/invoices"],
    ["//localhost/invoices", "/invoices"],
    ["http://localhost:3000", null],
    ["http://localhost/v1", "/v1"],
  ])("reads %s as %s", (url, path) => {
    expect(requestPathOf(url)).toBe(path)
  })

  it.each([
    ["https://api.stripe.com/v1/charges", "a named host"],
    ["//cdn.example.com/a.js", "a named host without a scheme"],
    ["invoices", "a relative URL"],
    ["*", "a substitution alone"],
    ["*api", "a substitution leading a segment it does not end"],
    ["/*/*", "a path with nothing but substitutions"],
  ])("reads no path from %s — %s", (url) => {
    expect(requestPathOf(url)).toBeNull()
  })
})
