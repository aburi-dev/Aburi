import type { CallArguments } from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  instanceBase,
  joinedUrl,
  requestOption,
  statedOption,
  underBase,
  writtenOption,
} from "../src/requests"

const handed = (overrides: Partial<CallArguments>): CallArguments => ({
  argumentCount: 1,
  literalArgs: [null],
  ...overrides,
})

const open = handed({
  openObjectArgs: [
    { members: { url: ["/users/", ""], method: "POST", body: null }, settled: ["method", "body"] },
  ],
})

describe("requestOption", () => {
  it.each([
    ["a member's text", handed({ objectArgs: [{ method: "PUT" }] }), "method", { text: "PUT" }],
    [
      "a member's template, each substitution a star",
      handed({ objectArgs: [{ url: null }], objectTemplateArgs: [{ url: ["/users/", ""] }] }),
      "url",
      { text: "/users/*" },
    ],
    [
      "a member the source does not spell",
      handed({ objectArgs: [{ url: null }] }),
      "url",
      { text: null },
    ],
    ["a name the object does not have", handed({ objectArgs: [{}] }), "method", "absent"],
    ["a call handed no options", handed({ argumentCount: 0, literalArgs: [] }), "method", "absent"],
    ["a literal in the options' place", handed({ literalArgs: ["undefined"] }), "method", "absent"],
    [
      "a template in the options' place",
      handed({ templateArgs: [["/users/", ""]] }),
      "method",
      "absent",
    ],
    ["options that are no object literal", handed({}), "method", "unread"],
    ["a member written after a spread", open, "method", { text: "POST" }],
    ["one written after a spread the source does not spell", open, "body", { text: null }],
    ["a member a spread may replace", open, "url", "unread"],
    ["a member a spread may add", open, "baseURL", "unread"],
  ])("reads %s", (_label, call, name, option) => {
    expect(requestOption(call, 0, name)).toEqual(option)
  })
})

describe("writtenOption", () => {
  it.each([
    ["a member a spread may replace, as written", open, "url", { text: "/users/*" }],
    ["one a spread may add as unread", open, "baseURL", "unread"],
    [
      "a member of an object with no spread",
      handed({ objectArgs: [{ a: "b" }] }),
      "a",
      { text: "b" },
    ],
  ])("reads %s", (_label, call, name, option) => {
    expect(writtenOption(call, 0, name)).toEqual(option)
  })
})

describe("statedOption", () => {
  it.each([
    ["the text", { text: "PUT" }, "PUT"],
    ["a star for a value the source does not spell", { text: null }, "*"],
    ["a star for options it does not", "unread", "*"],
    ["what stands for none", "absent", "GET"],
  ] as const)("is %s", (_label, option, stated) => {
    expect(statedOption(option, "GET")).toBe(stated)
  })
})

describe("a URL under a base", () => {
  it.each([
    ["one slash between the two", "/api/", "/users", "/api/users"],
    ["a base that is a host", "https://a.test", "users", "https://a.test/users"],
    ["a base the source does not spell", null, "/users", "*/users"],
    ["a URL with a scheme, as written", "/api", "https://a.test/x", "https://a.test/x"],
    ["a URL two slashes lead, as written", "/api", "//a.test/x", "//a.test/x"],
    ["a URL whose scheme a substitution holds, as written", "/api", "*://a.test/x", "*://a.test/x"],
    ["no prefix a leading substitution leaves unsaid", "/api", "*/list", "*/list"],
    ["none under a base the source does not spell either", null, "*/list", "*/list"],
    ["none under this machine", "http://localhost:3000/api", "*/list", "*/list"],
    ["none for a URL that is all a substitution", "/api", "*?page=*", "*?page=*"],
    ["one before text a substitution runs into", "/api", "*s/1", "*/*s/1"],
    [
      "the host its base names outside the workspace",
      "https://a.test/v1",
      "*/x",
      "https://a.test/v1/*/x",
    ],
  ])("is joined with %s", (_label, base, url, joined) => {
    expect(joinedUrl(base, url)).toBe(joined)
  })

  it("takes the first base stated, and is as written where none is", () => {
    expect(underBase("/users", "absent", { text: "/a" }, { text: "/b" })).toBe("/a/users")
    expect(underBase("/users", "unread", "absent")).toBe("/users")
  })
})

describe("the base an instance is made with", () => {
  it.each([
    ["the one its options state", handed({ objectArgs: [{ base: "/api" }] }), { text: "/api" }],
    ["none where they state none", handed({ objectArgs: [{}] }), "absent"],
    ["none where it is handed no options", handed({ argumentCount: 0, literalArgs: [] }), "absent"],
    ["one unspelled where a spread may add it", open, { text: null }],
    ["one unspelled where the call that made it goes unsaid", undefined, { text: null }],
  ])("is %s", (_label, args, base) => {
    expect(instanceBase(args, "base")).toEqual(base)
  })
})
