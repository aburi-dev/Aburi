import { httpRoute, makeIR, makeSymbol, relativePath } from "@aburi/test-support"
import type { IR, Symbol as IRSymbol, Route } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { changedRoutes, removedRoutes } from "../src"
import { diffOf, withSkipped } from "./helpers"

const get = (path: string) => httpRoute("GET", path)
const query = (path: string): Route => ({ protocol: "trpc", method: "query", path })

type Overrides = Omit<Partial<IRSymbol>, "id" | "name" | "component" | "source">

/** A handler in `src/<file>.ts` that serves `routes`. */
function serving(at: string, routes: readonly Route[], overrides: Overrides = {}): IRSymbol {
  const [file, name = "handler"] = at.split("#")
  return makeSymbol({
    ...overrides,
    id: `ts:src/${file}.ts#${name}`,
    name,
    ...(routes.length === 0 ? {} : { routes: [...routes] }),
  })
}

const documents = (base: readonly IRSymbol[], head: readonly IRSymbol[]) => ({
  base: makeIR({ symbols: [...base] }),
  head: makeIR({ symbols: [...head] }),
})

const written = (routes: readonly Route[]) =>
  routes.map(({ method, path }) => `${method} ${path}`).join(", ")

function compare(compared: { base: IR; head: IR }) {
  const sides = { ...compared, changes: diffOf(compared.base, compared.head).symbols }
  return {
    removed: removedRoutes(sides).map(
      ({ route, symbols }) => `${written([route])} < ${symbols.map(({ id }) => id).join(", ")}`,
    ),
    changed: changedRoutes(sides).map(
      ({ after, lost, gained }) => `${after.id}: ${written(lost)} -> ${written(gained)}`,
    ),
  }
}

const inTests: Overrides = { inTestFile: true }
const markedAsTest: Overrides = { testCode: true }

describe("the endpoints a head no longer serves", () => {
  it.each<[string, IRSymbol[], IRSymbol[], string[]]>([
    [
      "a route whose handler is gone",
      [serving("a", [get("/a")]), serving("b", [get("/b")])],
      [serving("b", [get("/b")])],
      ["GET /a < ts:src/a.ts#handler"],
    ],
    [
      "a route a handler that is still there lost",
      [serving("a", [get("/a"), get("/b")])],
      [serving("a", [get("/a")])],
      ["GET /b < ts:src/a.ts#handler"],
    ],
    [
      "one endpoint once, with each Symbol that served it",
      [serving("a", [get("/x/{id}")]), serving("b", [get("/x/{key}")])],
      [serving("c", [])],
      ["GET /x/{id} < ts:src/a.ts#handler, ts:src/b.ts#handler"],
    ],
    [
      "the old path of a route whose handler, itself unchanged, is mounted under another",
      [serving("a", [get("/v1/a")])],
      [serving("a", [get("/v2/a")])],
      ["GET /v1/a < ts:src/a.ts#handler"],
    ],
    [
      "a method the path no longer answers",
      [serving("a", [get("/a"), httpRoute("DELETE", "/a")])],
      [serving("a", [get("/a")])],
      ["DELETE /a < ts:src/a.ts#handler"],
    ],
    [
      "a procedure",
      [serving("a", [query("post.byId")])],
      [serving("a", [query("posts.byId")])],
      ["query post.byId < ts:src/a.ts#handler"],
    ],
    [
      "a route only a test still serves",
      [serving("a", [get("/a")])],
      [serving("a.test", [get("/a")], inTests)],
      ["GET /a < ts:src/a.ts#handler"],
    ],
    [
      "a route only what its language marks as a test still serves",
      [serving("a", [get("/a")])],
      [serving("b", [get("/a")], markedAsTest)],
      ["GET /a < ts:src/a.ts#handler"],
    ],
    [
      "a route under a prefix no file says, one of two that write the same path",
      [serving("a", [get("*/")]), serving("b", [get("*/")])],
      [serving("b", [get("*/")])],
      ["GET */ < ts:src/a.ts#handler"],
    ],
    [
      "a route whose path another had already, under a prefix the head cannot read",
      [serving("a", [get("*/users")]), serving("b", [get("/api/users")])],
      [serving("b", [get("/api/users")])],
      ["GET */users < ts:src/a.ts#handler"],
    ],
    [
      "each of two routes gone beside a new router's own path, under a prefix no file says",
      [serving("a", [get("/admin/{id}")]), serving("b", [get("/reports")])],
      [serving("c#fresh", [get("*/")])],
      ["GET /admin/{id} < ts:src/a.ts#handler", "GET /reports < ts:src/b.ts#handler"],
    ],
    [
      "one of two routes that end as the one a new router serves under such a prefix",
      [serving("a", [get("/v1/users")]), serving("b", [get("/v2/users")])],
      [serving("c#fresh", [get("*/users")])],
      ["GET /v2/users < ts:src/b.ts#handler"],
    ],
  ])("hold %s", (_, base, head, expected) => {
    expect(compare(documents(base, head)).removed).toEqual(expected)
  })

  it.each<[string, IRSymbol[], IRSymbol[]]>([
    [
      "a route another handler serves now",
      [serving("a", [get("/a")])],
      [serving("b#other", [get("/a")])],
    ],
    [
      "a route whose parameter was renamed",
      [serving("a", [get("/a/{id}")])],
      [serving("a", [get("/a/{key}")])],
    ],
    [
      "a route a handler of every method answers",
      [serving("a", [get("/a")])],
      [serving("a", [httpRoute("*", "/a")])],
    ],
    [
      "both methods of a path a new handler of every method answers",
      [serving("a", [get("/a"), httpRoute("DELETE", "/a")])],
      [serving("b#other", [httpRoute("*", "*/a")])],
    ],
    [
      "a router's own path the head no longer reads the mount of",
      [serving("a", [get("/admin")])],
      [serving("a", [get("*/")])],
    ],
    [
      "a route whose prefix only one side's scan read",
      [serving("a", [get("*/a")]), serving("b", [get("/api/b")])],
      [serving("a", [get("/api/a")]), serving("b", [get("*/b")])],
    ],
    [
      "a route of a handler the head serves somewhere its scan could not place",
      [serving("a", [get("/a")])],
      [serving("a", [], { unplacedRoutes: true })],
    ],
    [
      "a test's route another test serves",
      [serving("a.test", [get("/a")], inTests)],
      [serving("b.test#other", [get("/a")], inTests)],
    ],
    [
      "a route under an unread prefix that moved",
      [serving("a", [get("*/a")])],
      [serving("b#other", [get("*/a")])],
    ],
  ])("leave out %s", (_, base, head) => {
    expect(compare(documents(base, head)).removed).toEqual([])
  })

  it("leave out the routes of a file the head's scan skipped, which may still serve them", () => {
    const { base, head } = documents([serving("a", [get("/a")])], [])
    const skipped = [{ path: relativePath("src/a.ts"), reason: "over-size" as const, detail: "" }]
    expect(compare({ base, head: withSkipped(head, skipped) }).removed).toEqual([])
  })
})

describe("the Symbols that serve another endpoint than they did", () => {
  it.each<[string, IRSymbol[], IRSymbol[], string[]]>([
    [
      "a handler the diff has no entry for, mounted under another path",
      [serving("a", [get("/v1/a")])],
      [serving("a", [get("/v2/a")])],
      ["ts:src/a.ts#handler: GET /v1/a -> GET /v2/a"],
    ],
    [
      "a handler edited as its method changed",
      [serving("a", [get("/a")])],
      [serving("a", [httpRoute("POST", "/a")], { confidence: "low" })],
      ["ts:src/a.ts#handler: GET /a -> POST /a"],
    ],
    [
      "none that gained a route",
      [serving("a", [get("/a")])],
      [serving("a", [get("/a"), get("/b")])],
      [],
    ],
    ["none that lost one", [serving("a", [get("/a"), get("/b")])], [serving("a", [get("/a")])], []],
    [
      "none whose parameter was renamed",
      [serving("a", [get("/a/{id}")])],
      [serving("a", [get("/a/{key}")])],
      [],
    ],
    [
      "none a side of which serves a route its scan could not place",
      [serving("a", [get("/a")])],
      [serving("a", [get("/b")], { unplacedRoutes: true })],
      [],
    ],
  ])("are %s", (_, base, head, expected) => {
    expect(compare(documents(base, head)).changed).toEqual(expected)
  })
})
