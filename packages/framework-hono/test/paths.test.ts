import { describe, expect, it } from "vitest"
import { honoRoutePaths } from "../src/index"

describe("honoRoutePaths", () => {
  it.each([
    [["/users/:id"], ["/users/{id}"]],
    [["/api", "/users"], ["/api/users"]],
    [["/api", "/"], ["/api"]],
    [["/", "/"], ["/"]],
    [["/posts/:id?"], ["/posts", "/posts/{id}"]],
    [
      ["/api", "/:id?"],
      ["/api", "/api/{id}"],
    ],
    [["/api/*"], ["/api/{...}"]],
    [["*"], ["/{...}"]],
  ])("translates %j to %j", (pieces, paths) => {
    expect(honoRoutePaths(pieces)).toEqual(paths)
  })

  it.each([
    ["a piece the module computes", ["/api", null]],
    ["a parameter its pattern narrows", ["/post/:id{[0-9]+}"]],
    ["a wildcard within a segment", ["/static/*.css"]],
    [
      "a segment Hono matches as written but the declared form reads as a parameter",
      ["/files/{name}"],
    ],
    ["a wildcard before the last segment", ["/wild/*/card"]],
    ["an optional parameter before the last segment", ["/:lang?/docs"]],
    ["an optional group, which Hono has none of", ["/posts{/:id}"]],
    ["a named wildcard, which Hono matches as written", ["/files/*path"]],
  ])("refuses %s", (_label, pieces) => {
    expect(honoRoutePaths(pieces)).toBeNull()
  })
})
