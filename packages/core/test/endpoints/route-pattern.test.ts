import { describe, expect, it } from "vitest"
import { routePathOfPattern } from "../../src"

describe("routePathOfPattern", () => {
  it.each<[string[], boolean, string]>([
    [["/users", ":id"], false, "/users/{id}"],
    [["users/", "/:id/"], false, "/users/{id}"],
    [["/files/*"], false, "/files/{...}"],
    [["/files/*path"], false, "/files/{path...}"],
    [["/files/{*path}"], false, "/files/{path...}"],
    [["billing", ":id"], true, "*/billing/{id}"],
    [["", ""], true, "*/"],
    [[], false, "/"],
  ])("writes %j as a route path", (pieces, unknownPrefix, path) => {
    expect(routePathOfPattern(pieces, { unknownPrefix })).toBe(path)
  })

  it.each([
    ["/users/:id?", "an optional parameter"],
    ["/users/:id(\\d+)", "a regular expression"],
    ["/users/ab*cd", "a wildcard within a segment"],
    ["/users/{:id}", "an optional group"],
    ["/users/:1st", "a parameter no name spells"],
  ])("refuses %s — %s", (pattern) => {
    expect(routePathOfPattern([pattern])).toBeNull()
  })
})
