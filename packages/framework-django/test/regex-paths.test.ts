import { describe, expect, it } from "vitest"
import { regexPath } from "../src/regex-paths"

describe("regexPath", () => {
  it.each([
    ["^articles/$", "/articles"],
    ["^$", "/"],
    ["^articles/(?P<year>[0-9]{4})/$", "/articles/{year}"],
    ["^articles/(?P<slug>[\\w-]+)/?$", "/articles/{slug}"],
    ["^archive/([0-9]{4})/$", "/archive/{arg}"],
    ["^users/(?P<name>[^/]+)/$", "/users/{name}"],
    ["^n/(?P<pid>[^/.]+)/kids$", "/n/{pid}/kids"],
    ["^n/(?P<pid>[^\\]/]+/x)/kids$", null],
    ["^sitemap\\.xml$", "/sitemap.xml"],
    ["^files/(?P<path>.*)$", "/files/{path...}"],
    ["^.*$", "/{rest...}"],
    ["^app/", "/app/{rest...}"],
    ["articles/$", "*/articles"],
    ["^(?P<path>.*)/raw/$", null],
    ["^(?P<name>\\w+)\\.json$", null],
    ["^(?:a/b)/$", null],
    ["^[a-z]+/$", null],
  ])("reads %s as %s", (pattern, path) => {
    expect(regexPath(pattern, true)).toBe(path)
  })

  it("leaves nothing open for the pattern of an include", () => {
    expect(regexPath("^api/", false)).toBe("/api")
  })
})
