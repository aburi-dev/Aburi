import { describe, expect, it } from "vitest"
import { httpMatchScore, readRoutePath } from "../../src/endpoints/endpoint-match"
import { splitHttpPath } from "../../src/endpoints/endpoint-path"

function score(request: string, route: string): number {
  const path = splitHttpPath(request)
  const read = readRoutePath(route)
  if (path === null || read === null) throw new Error(`unreadable: ${request} ${route}`)
  return httpMatchScore(path, read)
}

describe("httpMatchScore", () => {
  it.each([
    ["/api/invoices", "/api/invoices", 2],
    ["/api/invoices/42", "/api/invoices/{id}", 2],
    ["/api/invoices/*", "/api/invoices/{id}", 2],
    ["/api/invoices/*", "/api/invoices/latest", 2],
    ["/api/inv-*", "/api/inv-2024", 1],
    ["/api/files", "/api/files/{path...}", 2],
    ["/api/files/a/b/c", "/api/files/{path...}", 2],
    ["/api/invoices", "/api/{name...}", 1],
    ["*/billing/invoices/*", "*/billing/invoices/{id}", 2],
    ["*/invoices", "/api/invoices", 1],
    ["/api/v1/invoices", "*/invoices", 1],
    ["*/v1/invoices", "*/invoices", 1],
    ["/health", "/health", 1],
    ["/", "/", 0],
  ])("scores %s against %s as %i", (request, route, expected) => {
    expect(score(request, route)).toBe(expected)
  })

  it.each([
    ["/api/invoices", "/api/users", "a literal differs"],
    ["/api/invoices/42/lines", "/api/invoices/{id}", "the request is longer"],
    ["/api", "/api/invoices/{id}", "the request is shorter"],
    ["/API/invoices", "/api/invoices", "literals compare by case"],
    ["/api/inv-*", "/api/users", "a glob misses the literal"],
    ["*/billing/invoices/*", "*/billing/{id}", "the request is one segment longer"],
    ["/api/invoices", "*/", "a route behind an unknown prefix shares no literal"],
    ["*/*", "/api/{id}", "a request behind an unknown prefix shares no literal"],
  ])("does not match %s to %s — %s", (request, route) => {
    expect(score(request, route)).toBe(-1)
  })
})
