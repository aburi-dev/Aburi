import { fp, httpRoute, makeSymbol } from "@aburi/test-support"
import type { Symbol as IRSymbol, Route } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { diffSymbols } from "./helpers"

const handlerIn = (file: string, routes: readonly Route[], seed = "same"): IRSymbol =>
  makeSymbol({
    id: `ts:${file}#GET`,
    name: "GET",
    fingerprint: fp(seed),
    ...(routes.length === 0 ? {} : { routes: [...routes] }),
  })

/** The one change of a handler that moved file, as git reports the rename. */
function moveOf(was: readonly Route[], now: readonly Route[], headSeed?: string) {
  const [from, to] = ["src/a/route.ts", "src/b/route.ts"]
  const { symbols } = diffSymbols([handlerIn(from, was)], [handlerIn(to, now, headSeed)], {
    gitRenames: new Map([[from, to]]),
  })
  return symbols[0]
}

const get = (path: string) => httpRoute("GET", path)
const procedure = (path: string): Route => ({ protocol: "trpc", method: "query", path })

describe("a Symbol that moved, read by the endpoints it serves", () => {
  it.each<[string, readonly Route[], readonly Route[]]>([
    ["another path", [get("/api/orders")], [get("/api/admin/orders")]],
    ["another method", [get("/api/orders")], [httpRoute("DELETE", "/api/orders")]],
    ["one route less", [get("/a"), get("/b")], [get("/a")]],
    ["one route more", [get("/a")], [get("/a"), get("/b")]],
    ["none any more", [get("/a")], []],
    ["a parameter where a word was", [get("/orders/mine")], [get("/orders/{id}")]],
    ["the rest of a path where one segment was", [get("/f/{path}")], [get("/f/{path...}")]],
    ["another path under a prefix neither file says", [get("*/a")], [get("*/b/a")]],
    ["another procedure path", [procedure("post.byId")], [procedure("posts.byId")]],
  ])("is moved+changed where it serves %s, its body as it was", (_, was, now) => {
    expect(moveOf(was, now)).toMatchObject({
      status: "moved+changed",
      delta: { routesChanged: true, apiChanged: false, logicChanged: false, syntaxChanged: false },
    })
  })

  it.each<[string, readonly Route[], readonly Route[]]>([
    ["the same endpoints", [get("/a"), get("/b")], [get("/a"), get("/b")]],
    ["the same path, its parameter renamed", [get("/orders/{id}")], [get("/orders/{orderId}")]],
    ["a path whose prefix only the head says", [get("*/orders")], [get("/api/orders")]],
    ["a path whose prefix only the base says", [get("/api/orders")], [get("*/orders")]],
    ["the root under a prefix only the head says", [get("*/")], [get("/api")]],
    ["endpoints the base's scan may not have read", [], [get("/api/orders")]],
  ])("is moved where it serves %s", (_, was, now) => {
    expect(moveOf(was, now)?.status).toBe("moved")
  })

  it("says on a pair that changed otherwise whether its endpoints changed too", () => {
    const deltaOf = (now: string) => {
      const change = moveOf([get("/a")], [get(now)], "edited")
      return change !== undefined && "delta" in change ? change.delta.routesChanged : undefined
    }
    expect([deltaOf("/a"), deltaOf("/b")]).toEqual([false, true])
  })
})

describe("a Symbol that stayed where it is", () => {
  it("is unchanged where only its endpoints differ, which a mount or a controller above it moved", () => {
    const { symbols, summary } = diffSymbols(
      [handlerIn("src/a.ts", [get("/api/orders")])],
      [handlerIn("src/a.ts", [get("/v2/orders")])],
    )
    expect(symbols).toEqual([])
    expect(summary.unchanged).toBe(1)
  })
})
