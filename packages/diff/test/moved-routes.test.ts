import { fp, httpRoute, makeSymbol } from "@aburi/test-support"
import type { Symbol as IRSymbol, Route } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { diffSymbols } from "./helpers"

const UNPLACED = "unplaced"

/** What a Symbol serves, `UNPLACED` for an endpoint its scan found no path for. */
type Served = readonly (Route | typeof UNPLACED)[]

const handlerIn = (file: string, served: Served, seed = "same"): IRSymbol => {
  const routes = served.filter((route) => route !== UNPLACED)
  return makeSymbol({
    id: `ts:${file}#GET`,
    name: "GET",
    fingerprint: fp(seed),
    ...(routes.length === 0 ? {} : { routes }),
    ...(served.includes(UNPLACED) ? { unplacedRoutes: true } : {}),
  })
}

/** The one change of a handler that moved file, as git reports the rename. */
function moveOf(was: Served, now: Served, headSeed?: string) {
  const [from, to] = ["src/a/route.ts", "src/b/route.ts"]
  const { symbols } = diffSymbols([handlerIn(from, was)], [handlerIn(to, now, headSeed)], {
    gitRenames: new Map([[from, to]]),
  })
  return symbols[0]
}

const get = (path: string) => httpRoute("GET", path)
const procedure = (path: string): Route => ({ protocol: "trpc", method: "query", path })

describe("a Symbol that moved, read by the endpoints it serves", () => {
  it.each<[string, Served, Served]>([
    ["another path", [get("/api/orders")], [get("/api/admin/orders")]],
    ["another method", [get("/api/orders")], [httpRoute("DELETE", "/api/orders")]],
    ["one route less", [get("/a"), get("/b")], [get("/a")]],
    ["one route more", [get("/a")], [get("/a"), get("/b")]],
    ["none any more", [get("/a")], []],
    ["a parameter where a word was", [get("/orders/mine")], [get("/orders/{id}")]],
    ["the rest of a path where one segment was", [get("/f/{path}")], [get("/f/{path...}")]],
    ["another path under a prefix neither file says", [get("*/a")], [get("*/b/a")]],
    ["another procedure path", [procedure("post.byId")], [procedure("posts.byId")]],
    ["another than the one its base placed", [get("/a"), UNPLACED], [get("/b")]],
    ["one the base, all placed, did not", [get("/a")], [get("/b"), UNPLACED]],
  ])("is moved+changed where it serves %s, its body as it was", (_, was, now) => {
    expect(moveOf(was, now)).toMatchObject({
      status: "moved+changed",
      delta: { routesChanged: true, apiChanged: false, logicChanged: false, syntaxChanged: false },
    })
  })

  it.each<[string, Served, Served]>([
    ["the same endpoints", [get("/a"), get("/b")], [get("/a"), get("/b")]],
    ["the same path, its parameter renamed", [get("/orders/{id}")], [get("/orders/{orderId}")]],
    ["a path whose prefix only the head says", [get("*/orders")], [get("/api/orders")]],
    ["a path whose prefix only the base says", [get("/api/orders")], [get("*/orders")]],
    ["the root under a prefix only the head says", [get("*/")], [get("/api")]],
    ["endpoints the base's scan may not have read", [], [get("/api/orders")]],
    ["endpoints the head's scan placed nowhere", [procedure("post.byId")], [UNPLACED]],
    ["one the head's scan placed nowhere", [get("/a"), get("/b")], [get("/a"), UNPLACED]],
    ["one the base's scan placed nowhere", [get("/a"), UNPLACED], [get("/a"), get("/b")]],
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
