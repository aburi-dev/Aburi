import { describe, expect, it } from "vitest"
import {
  compareMatchScores,
  httpMatchScore,
  type MatchScore,
  readRoutePath,
} from "../../src/endpoints/endpoint-match"
import { splitHttpPath } from "../../src/endpoints/endpoint-path"

function score(request: string, route: string): MatchScore | null {
  const path = splitHttpPath(request)
  const read = readRoutePath(route)
  if (path === null || read === null) throw new Error(`unreadable: ${request} ${route}`)
  return httpMatchScore(path, read)
}

describe("httpMatchScore", () => {
  it.each([
    ["/api/invoices", "/api/invoices", [2, 0, 0]],
    ["/api/invoices/42", "/api/invoices/{id}", [2, 0, 1]],
    ["/api/invoices/*", "/api/invoices/{id}", [2, 0, 1]],
    ["/api/invoices/*", "/api/invoices/latest", [2, 0, 0]],
    ["/api/inv-*", "/api/inv-2024", [1, 1, 0]],
    ["/api/items*", "/api/items", [1, 1, 0]],
    ["/api/files", "/api/files/{path...}", [2, 0, 0]],
    ["/api/files/a/b/c", "/api/files/{path...}", [2, 0, 0]],
    ["/api/files/a/b/c", "/api/files/{path}/{...}", [2, 0, 1]],
    ["/api/invoices", "/api/{name...}", [1, 0, 0]],
    ["*/billing/invoices/*", "*/billing/invoices/{id}", [2, 0, 1]],
    ["*/invoices", "/api/invoices", [1, 0, 0]],
    ["/api/v1/invoices", "*/invoices", [1, 0, 0]],
    ["*/v1/invoices", "*/invoices", [1, 0, 0]],
    ["*/inv-*", "/api/inv-2024", [0, 1, 0]],
    ["/health", "/health", [1, 0, 0]],
    ["/", "/", [0, 0, 0]],
  ])("scores %s against %s as %j", (request, route, [exact, partial, parameters]) => {
    expect(score(request, route)).toMatchObject({ exact, partial, parameters })
  })

  it.each([
    ["/api/invoices", "/api/users", "a literal differs"],
    ["/api/invoices/42/lines", "/api/invoices/{id}", "the request is longer"],
    ["/api", "/api/invoices/{id}", "the request is shorter"],
    ["/API/invoices", "/api/invoices", "literals compare by case"],
    ["/api/inv-*", "/api/users", "a glob misses the literal"],
    ["*/billing/invoices/*", "*/billing/{id}", "the request is one segment longer"],
    ["/api/invoices", "*/", "a route behind an unknown prefix shares no literal"],
    ["/docs", "/docs/{slug}/{...}", "a catch-all of one or more takes none"],
    ["*/*", "/api/{id}", "a request behind an unknown prefix shares no literal"],
    ["*/*", "*/{id}", "neither side writes text the other holds"],
  ])("does not match %s to %s: %s", (request, route) => {
    expect(score(request, route)).toBeNull()
  })

  it.each([
    ["/api/users/42", "/api/users/{id}", "/api/users/{rest...}", "a parameter over a catch-all"],
    ["/api/users/me", "/api/users/me", "/api/users/{id}", "a literal over a parameter"],
    [
      "/api/users/*",
      "/api/users/{id}",
      "/api/users/me",
      "a parameter over a literal a substitution may fill",
    ],
    ["/api/items*", "/api/items", "/api/{id}", "text a substitution follows over a parameter"],
    ["/api/a/b", "/api/{x}/b", "/api/{rest...}", "more literals over fewer"],
    ["/docs", "/docs", "/docs/{slug...}", "a route that ends there over a catch-all"],
    [
      "/docs/a",
      "/docs/{id}",
      "/docs/{slug}/{...}",
      "one parameter over a catch-all of one or more",
    ],
    [
      "/docs/a",
      "/docs/{slug}/{...}",
      "/docs/{slug...}",
      "a required catch-all over an optional one",
    ],
  ])("ranks %s served by %s over %s: %s", (request, closer, looser) => {
    const a = score(request, closer)
    const b = score(request, looser)
    if (a === null || b === null) throw new Error("both routes serve the request")
    expect(compareMatchScores(a, b)).toBeGreaterThan(0)
  })
})
