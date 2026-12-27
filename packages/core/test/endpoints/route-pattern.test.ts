import { describe, expect, it } from "vitest"
import { routePathOfPattern, routePathsOfPattern, routePathsOfSegments } from "../../src"

describe("routePathsOfPattern", () => {
  it.each<[string[], boolean, string[]]>([
    [["/users", ":id"], false, ["/users/{id}"]],
    [["users/", "/:id/"], false, ["/users/{id}"]],
    [["/files/*"], false, ["/files/{...}"]],
    [["billing", ":id"], true, ["*/billing/{id}"]],
    [["", ""], true, ["*/"]],
    [[], false, ["/"]],
  ])("writes %j as a route path", (pieces, unknownPrefix, paths) => {
    expect(routePathsOfPattern(pieces, { unknownPrefix })).toEqual(paths)
  })

  it.each([
    ["one segment at least", "/files/*path", ["/files/{path}/{...}"]],
    ["any number of them, braced", "/files/{*path}", ["/files/{path...}"]],
    ["any number of them, its slash braced too", "/files{/*path}", ["/files/{path...}"]],
    ["any number of them, a slash after", "/files/{*path}/", ["/files/{path...}"]],
  ])("reads a named wildcard as %s", (_, pattern, paths) => {
    expect(routePathsOfPattern([pattern])).toEqual(paths)
  })

  it.each([
    ["a last parameter", "/users/:id?", ["/users", "/users/{id}"]],
    ["a parameter before others", "/:lang?/about", ["/about", "/{lang}/about"]],
    ["a group holding its slash", "/users{/:id}", ["/users", "/users/{id}"]],
    ["a group past the slash", "/users/{:id}", ["/users", "/users/{id}"]],
    ["a group of several segments", "/users{/:id/edit}", ["/users", "/users/{id}/edit"]],
    ["a group before others", "{/:lang}/about", ["/about", "/{lang}/about"]],
    ["part of a segment", "/item{s}", ["/item", "/items"]],
    [
      "a group within a group",
      "/users{/:id{/edit}}",
      ["/users", "/users/{id}", "/users/{id}/edit"],
    ],
    [
      "each of several parameters, which one segment always fills as the first",
      "/log/:year?/:month?",
      ["/log", "/log/{year}", "/log/{year}/{month}"],
    ],
    [
      "a group before a wildcard",
      "{/:lang}/docs/{*path}",
      ["/docs/{path...}", "/{lang}/docs/{path...}"],
    ],
  ])("serves a route without and with %s", (_, pattern, paths) => {
    expect(routePathsOfPattern([pattern])).toEqual(paths)
  })

  it.each([
    ["/users/:id(\\d+)", "a regular expression"],
    ["/users/:id+", "a repeated parameter"],
    ["/users/ab*cd", "a wildcard within a segment"],
    ["/users/:1st", "a parameter no name spells"],
    ["/file{.:ext}", "a parameter within a segment"],
    ["/{:tenant}api", "text past a group that ends with a parameter"],
    ["/x/:id{s}", "a group past a parameter that goes on as text"],
    ["/x/:id{-}s", "text past a group past a parameter"],
    ["/x{/:id{s}}", "a group within a group past a parameter"],
    ["/users{/:id", "a group never closed"],
    ["/users/:id}", "a brace never opened"],
    ["/a\\{b\\}", "an escaped brace"],
    ["/files/{*path}/raw", "a wildcard before the last segment"],
    ["/:a?/:b?/:c?/:d?/:e?", "more optional parts than a route has"],
    [`/a${"{".repeat(50_000)}`, "a run of braces"],
  ])("refuses %s — %s", (pattern) => {
    expect(routePathsOfPattern([pattern])).toBeNull()
  })
})

describe("routePathOfPattern", () => {
  it.each([
    ["the one path a pattern is served at", "/users/:id", "/users/{id}"],
    ["none for a pattern served at two", "/users/:id?", null],
    ["none for a pattern the route form has no spelling for", "/users/:id(\\d+)", null],
  ])("gives %s", (_, pattern, path) => {
    expect(routePathOfPattern([pattern])).toBe(path)
  })
})

describe("routePathsOfSegments", () => {
  const read = (written: string) =>
    routePathsOfSegments(
      written
        .split(" ")
        .filter((text) => text.length > 0)
        .map((text) => ({ text: text.replace(/\?$/, ""), optional: text.endsWith("?") })),
    )

  it.each<[string, string[] | null]>([
    ["", ["/"]],
    ["users {id}", ["/users/{id}"]],
    ["en? docs {...}", ["/docs/{...}", "/en/docs/{...}"]],
    ["{a}? {b}?", ["/", "/{a}", "/{a}/{b}"]],
    ["a? b? c? d? e?", null],
    ["{...} users", null],
    ["..", null],
  ])("serves a route of %j at each path its optional segments leave", (written, paths) => {
    expect(read(written)).toEqual(paths)
  })
})
