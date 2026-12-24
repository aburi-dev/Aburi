import { fp, guardedBody, httpRoute } from "@aburi/test-support"
import type { Symbol as IRSymbol, Route } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { matchStageServedRoutes } from "../src"
import { diffSchemaViolations } from "./diff-schema"
import { bare, changesBetween, diffSymbols, fn, RENDER, stagePairNames } from "./helpers"

/** A registration, whose body no two share. */
const serving = (name: string, ...routes: Route[]): IRSymbol =>
  registered("src/routes.ts", name, ...routes)

const registered = (file: string, name: string, ...routes: Route[]): IRSymbol =>
  registeredOn("router", file, name, ...routes)

const registeredOn = (receiver: string, file: string, name: string, ...routes: Route[]): IRSymbol =>
  fn(file, name, name, {
    kind: "call",
    signature: null,
    derivedBy: [`call-statement:${receiver}.route`],
    routes,
  })

const routeMethod = (name: string, ...routes: Route[]): IRSymbol =>
  fn("src/users.controller.ts", name, name, { kind: "method", signature: null, routes })

const get = (path: string) => httpRoute("GET", path)

const query = (path: string): Route => ({ protocol: "trpc", method: "query", path })

const pairs = (base: readonly IRSymbol[], head: readonly IRSymbol[]) =>
  stagePairNames(matchStageServedRoutes(base, head, null).matched)

describe("matchStageServedRoutes", () => {
  it.each<[string, Route, Route]>([
    ["a renamed parameter", get("*/users/{id}"), get("*/users/{userId}")],
    ["a renamed rest parameter", get("/files/{path...}"), get("/files/{rest...}")],
    [
      "a parameter in each of two segments",
      get("/users/{u}/posts/{p}"),
      get("/users/{user}/posts/{post}"),
    ],
    ["one path under another name", get("/users"), get("/users")],
    ["a tRPC procedure under another name", query("post.byId"), query("post.byId")],
  ])("pairs two Symbols of one file that serve %s", (_, was, now) => {
    expect(pairs([serving("before", was)], [serving("after", now)])).toEqual(["before -> after"])
  })

  it.each<[string, Route, Route]>([
    ["another method", get("/users/{id}"), httpRoute("DELETE", "/users/{id}")],
    ["another literal segment", get("/users/{id}"), get("/orders/{id}")],
    ["a version prefix added", get("*/users/{id}"), get("*/v2/users/{id}")],
    ["a parameter where a literal was", get("/users/me"), get("/users/{id}")],
    ["a rest parameter where one segment was", get("/files/{name}"), get("/files/{name...}")],
    ["another tRPC key, spelled as a parameter is", query("user.{id}"), query("user.{userId}")],
    [
      "one path of a protocol not known here",
      { protocol: "rpc", method: "query", path: "users" },
      { protocol: "rpc", method: "query", path: "users" },
    ],
  ])("does not pair two that serve %s", (_, was, now) => {
    expect(pairs([serving("before", was)], [serving("after", now)])).toEqual([])
  })

  it.each<[string, IRSymbol, IRSymbol]>([
    [
      "of one class, under a prefix no file says",
      routeMethod("Users.remove", get("*/users/{id}")),
      routeMethod("Users.destroy", get("*/users/{userId}")),
    ],
    [
      "of two classes, where the whole path is said",
      routeMethod("Users.remove", get("/users/{id}")),
      routeMethod("Accounts.remove", get("/users/{userId}")),
    ],
    [
      "registered on two routers, where the whole path is said",
      registeredOn("admin", "src/routes.ts", "before", get("/users/{id}")),
      registeredOn("members", "src/routes.ts", "after", get("/users/{userId}")),
    ],
  ])("pairs two that serve one endpoint %s", (_, base, head) => {
    expect(pairs([base], [head])).toEqual([`${base.name} -> ${head.name}`])
  })

  it.each<[string, readonly IRSymbol[], readonly IRSymbol[]]>([
    [
      "two routers register one path under a prefix no file says",
      [registeredOn("admin", "src/routes.ts", "before", get("*/users/{id}"))],
      [registeredOn("members", "src/routes.ts", "after", get("*/users/{id}"))],
    ],
    [
      "two classes serve one path under a prefix no file says",
      [routeMethod("Admin.remove", get("*/users/{id}"))],
      [routeMethod("Members.remove", get("*/users/{id}"))],
    ],
    [
      "two apps chain one path under a prefix no file says",
      [fn("src/routes.ts", "admin", "admin", { routes: [get("*/users/{id}")] })],
      [fn("src/routes.ts", "members", "members", { routes: [get("*/users/{id}")] })],
    ],
    [
      "two bases serve the route",
      [serving("a", get("/users/{id}")), serving("b", get("/users/{user}"))],
      [serving("c", get("/users/{userId}"))],
    ],
    [
      "two heads serve the route",
      [serving("a", get("/users/{id}"))],
      [serving("b", get("/users/{user}")), serving("c", get("/users/{userId}"))],
    ],
    [
      "one Symbol's routes went to two",
      [serving("chain", get("/users/{id}"), httpRoute("PUT", "/users/{id}"))],
      [serving("read", get("/users/{id}")), serving("write", httpRoute("PUT", "/users/{id}"))],
    ],
    [
      "two Symbols' routes went to one",
      [serving("read", get("/users/{id}")), serving("write", httpRoute("PUT", "/users/{id}"))],
      [serving("chain", get("/users/{id}"), httpRoute("PUT", "/users/{id}"))],
    ],
    [
      "the two are of two kinds",
      [serving("before", get("/users/{id}"))],
      [{ ...serving("after", get("/users/{userId}")), kind: "function" }],
    ],
    [
      "the two are in two files",
      [registered("src/a.ts", "before", get("/users/{id}"))],
      [registered("src/b.ts", "after", get("/users/{userId}"))],
    ],
    ["neither serves one", [fn("src/a.ts", "before", "a")], [fn("src/a.ts", "after", "b")]],
  ])("pairs nothing where %s", (_, base, head) => {
    expect(pairs(base, head)).toEqual([])
  })
})

describe("a pair made on its routes, in the diff", () => {
  it("follows the file where git renamed it", () => {
    expect(
      changesBetween(
        [registered("src/users.ts", "before", get("/users/{id}"))],
        [registered("src/routes/users.ts", "after", get("/users/{userId}"))],
        { gitRenames: new Map([["src/users.ts", "src/routes/users.ts"]]) },
      ),
    ).toEqual(["moved+changed ts:src/users.ts#before -> ts:src/routes/users.ts#after"])
  })

  it("is evidence for the class holding it", () => {
    const controller = (name: string) => bare("src/users.controller.ts", name)
    const diff = diffSymbols(
      [controller("UsersController"), routeMethod("UsersController.remove", get("/users/{id}"))],
      [controller("UserController"), routeMethod("UserController.destroy", get("/users/{userId}"))],
    )
    expect(diff.symbols).toContainEqual(
      expect.objectContaining({
        after: expect.objectContaining({ name: "UserController" }),
        throughMembers: 1,
      }),
    )
  })

  it("leaves the Symbol an id already pairs out of the count", () => {
    const kept = serving("kept", get("/users/{id}"))
    expect(
      changesBetween(
        [kept, serving("before", get("/users/{user}"))],
        [kept, serving("after", get("/users/{userId}"))],
      ),
    ).toEqual(["moved+changed ts:src/routes.ts#before -> ts:src/routes.ts#after"])
  })

  it("says how many routes the two share, in a document the schema accepts", () => {
    const put = httpRoute("PUT", "/users/{id}")
    const diff = diffSymbols(
      [serving("before", get("/users/{id}"), put, httpRoute("DELETE", "/users/{id}"))],
      [serving("after", get("/users/{userId}"), put)],
    )
    expect(diff.symbols).toMatchObject([
      { status: "moved+changed", rationale: "name-signature", throughRoutes: 2 },
    ])
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it("is made before a body another registration shares is read", () => {
    const shared = {
      rules: guardedBody(RENDER),
      fingerprint: { ...fp(RENDER), logic: RENDER },
    }
    expect(
      changesBetween(
        [{ ...serving("users", get("/users/{id}")), ...shared }],
        [
          { ...serving("accounts", get("/accounts")), ...shared },
          serving("members", get("/users/{userId}")),
        ],
      ),
    ).toEqual([
      "added ts:src/routes.ts#accounts",
      "moved+changed ts:src/routes.ts#users -> ts:src/routes.ts#members",
    ])
  })
})
