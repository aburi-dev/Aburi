import { describe, expect, it } from "vitest"
import { angledSegment, bracedSegment, pathOf, spelledPath } from "../src/index"

describe("a path a route is written with", () => {
  it.each<[string, readonly (string | null)[], string | null]>([
    ["a literal path, whatever slashes it ends in", ["/users/"], "/users"],
    ["the root", [""], "/"],
    ["a parameter", ["/users/{id}"], "/users/{id}"],
    ["a converted parameter", ["/users/{id:int}/posts"], "/users/{id}/posts"],
    ["the rest of the path, last", ["/files/{rest:path}"], "/files/{rest...}"],
    ["the rest of the path, with more after it", ["/files/{rest:path}/meta"], null],
    ["a parameter beside text", ["/files/{name}.json"], null],
    ["a prefix the file does not spell", [null, "/users/{id}"], "*/users/{id}"],
    ["such a prefix that may end in a segment's beginning", [null, "-v2/users"], "*/users"],
    ["what it does not spell further along", ["/a/", null, "/b"], "*/b"],
    ["nothing but what it does not spell", [null, "/"], null],
    ["one that does not begin at the root", ["users"], null],
  ])("is read by its braces: %s", (_, pieces, path) => {
    expect(pathOf(pieces, bracedSegment)).toBe(path)
  })

  it.each<[string, string, string | null]>([
    ["a parameter", "/users/<id>", "/users/{id}"],
    ["a converted parameter", "/users/<int:id>", "/users/{id}"],
    ["one whose converter takes arguments", "/users/<string(length=2):code>", "/users/{code}"],
    ["the rest of the path", "/files/<path:rest>", "/files/{rest...}"],
    ["a parameter beside text", "/files/<name>.json", null],
  ])("is read by its angle brackets: %s", (_, written, path) => {
    expect(pathOf([written], angledSegment)).toBe(path)
  })
})

describe("a path as the middleware of a route spells it", () => {
  it.each([
    ["/users/{id}", "/users/{id}"],
    ["/", "/"],
    ["*/users", "<computed>"],
    [null, "<computed>"],
  ])("spells %s as %s", (path, spelled) => {
    expect(spelledPath(path)).toBe(spelled)
  })
})
