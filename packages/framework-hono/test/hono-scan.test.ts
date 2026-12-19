import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWithoutWarnings } from "@aburi/test-harness"
import { frameworkEntries, symbolById, useScratchWorkspace } from "@aburi/test-support"
import type { IR, Symbol as IRSymbol } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"
import { honoFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("hono-scan")

const lineup = { languages: [langTypescriptPlugin], frameworks: [honoFrameworkPlugin] }

/** `"<extKind> <confidence> <framework:hono: entries>"` for a classified Symbol. */
function classification(symbol: IRSymbol): string {
  return [symbol.extKind, symbol.confidence, ...frameworkEntries(symbol, "framework:hono:")].join(
    " ",
  )
}

/** `name: classification` per classified Symbol in `path`, sorted. */
function classifiedIn(ir: IR, path: string, kind?: IRSymbol["kind"]): string[] {
  return ir.symbols
    .filter((symbol) => symbol.source.file === path && symbol.extKind !== null)
    .filter((symbol) => kind === undefined || symbol.kind === kind)
    .map((symbol) => `${symbol.name}: ${classification(symbol)}`)
    .sort()
}

async function scanOf(source: string, path = "src/app.ts"): Promise<IR> {
  await workspace.writeSource(path, source)
  return scanWithoutWarnings(workspace.root, lineup)
}

const APP = [
  `import { Hono } from "hono"`,
  `import { cors } from "hono/cors"`,
  `import { users } from "./users"`,
  `export const app = new Hono<{ Bindings: Env }>().basePath("/api")`,
  `app.use("*", cors(), logger)`,
  `app.get("/posts/:id", requireUser, requireRole("admin"), (c) => c.json(show(c)))`,
  `app.on(["PUT", "DELETE"], "/posts/:id", requireUser, save)`,
  `app.get("/a", requireUser, list).post("/b", create)`,
  `app.route("/users", users)`,
  `app.onError((err, c) => c.text(report(err), 500))`,
  `app.notFound(missing)`,
  `export default app`,
  `function logger() {}`,
  `function requireUser() {}`,
  `function requireRole(role: string) { return role }`,
  `function show(c: unknown) { return c }`,
  `function save() {}`,
  `function list() {}`,
  `function create() {}`,
  `function report(err: unknown) { return String(err) }`,
  `function missing() {}`,
].join("\n")

describe("scan — a Hono app", () => {
  let ir: IR

  beforeEach(async () => {
    ir = await scanOf(APP)
  })

  it("classifies the app and every registration made on it", () => {
    expect(classifiedIn(ir, "src/app.ts")).toEqual([
      "app: framework:hono:app high framework:hono:app:Hono framework:hono:base-path:/api framework:hono:entry:export-default",
      "app__get__$posts$Zid__d0: framework:hono:route high framework:hono:route:app.get framework:hono:method:GET framework:hono:path:/api/posts/:id",
      "app__notFound__missing__d0: framework:hono:not-found-handler high framework:hono:not-found-handler:app.notFound",
      "app__onError__d0: framework:hono:error-handler high framework:hono:error-handler:app.onError",
      "app__on__$posts$Zid__d0: framework:hono:route high framework:hono:route:app.on framework:hono:method:PUT framework:hono:method:DELETE framework:hono:path:/api/posts/:id",
      "app__post__$a__d0: framework:hono:route high framework:hono:route:app.post framework:hono:route:app.get framework:hono:method:GET framework:hono:method:POST",
      "app__route__$users__d0: framework:hono:mount high framework:hono:mount:app.route",
      "app__use_____d0: framework:hono:middleware high framework:hono:middleware:app.use",
    ])
  })

  it.each([
    ["app__use_____d0", ["cors()", "logger"]],
    ["app__get__$posts$Zid__d0", ["requireUser", 'requireRole("admin")']],
    ["app__on__$posts$Zid__d0", ["requireUser"]],
    // One Symbol holds both routes, so each name says which route it guards.
    ["app__post__$a__d0", ["get:requireUser", "post:"]],
  ])("names what `%s` runs ahead of its handler", (name, middleware) => {
    expect(symbolById({ ir }, `ts:src/app.ts#${name}`).middleware).toEqual(middleware)
  })

  it.each([
    ["app__use_____d0", ["app.use", "cors", "logger"]],
    ["app__get__$posts$Zid__d0", ["c.json", "show", "requireUser"]],
    ["app__on__$posts$Zid__d0", ["app.on", "requireUser", "save"]],
    ["app__route__$users__d0", ["app.route", "users"]],
    ["app__onError__d0", ["c.text", "report"]],
    ["app__notFound__missing__d0", ["app.notFound", "missing"]],
  ])("calls what `%s` hands Hono by name", (name, calls) => {
    expect(symbolById({ ir }, `ts:src/app.ts#${name}`).calls.map(({ target }) => target)).toEqual(
      calls,
    )
  })
})

describe("scan — a const a chain of Hono's methods is bound to", () => {
  it.each([
    [
      "an app whose chain registers its routes",
      `const books = new Hono().get("/", (c) => c.json([])).post("/", create)`,
      "books: framework:hono:app high framework:hono:app:Hono",
    ],
    [
      "a view of another app under a base path",
      `const app = new Hono()\nconst v1 = app.basePath("/v1")`,
      "v1: framework:hono:app high framework:hono:app:app.basePath framework:hono:base-path:/v1",
    ],
    [
      "the routes a chain on another app registers, kept for their type",
      `const app = new Hono()\nconst route = app.get("/me", (c) => c.json({}))`,
      "route: framework:hono:route high framework:hono:route:app.get framework:hono:method:GET framework:hono:path:/me",
    ],
    [
      "an app a factory makes",
      `import { createFactory } from "hono/factory"\nconst factory = createFactory()\nconst api = factory.createApp()`,
      "api: framework:hono:app high framework:hono:app:factory.createApp",
    ],
    [
      "an app of a subclass of Hono's",
      `import { OpenAPIHono } from "@hono/zod-openapi"\nconst api = new OpenAPIHono()`,
      "api: framework:hono:app high framework:hono:app:OpenAPIHono",
    ],
  ])("classifies %s", async (_label, source, expected) => {
    const ir = await scanOf(`import { Hono } from "hono"\nfunction create() {}\n${source}`)
    expect(classifiedIn(ir, "src/app.ts").at(-1)).toBe(expected)
  })
})

describe("scan — a middleware definition", () => {
  it.each([
    [
      "createMiddleware",
      `import { createMiddleware } from "hono/factory"\nexport const auth = createMiddleware(async (c, next) => { await next() })`,
      "auth: framework:hono:middleware-definition high framework:hono:middleware-definition:createMiddleware",
    ],
    [
      "a namespace's createMiddleware",
      `import * as f from "hono/factory"\nexport const auth = f.createMiddleware(async (c, next) => { await next() })`,
      "auth: framework:hono:middleware-definition high framework:hono:middleware-definition:f.createMiddleware",
    ],
    [
      "a factory's createMiddleware",
      `import { createFactory } from "hono/factory"\nconst factory = createFactory<Env>()\nexport const auth = factory.createMiddleware(async (c, next) => { await next() })`,
      "auth: framework:hono:middleware-definition high framework:hono:middleware-definition:factory.createMiddleware",
    ],
    [
      "an annotation naming MiddlewareHandler",
      `import type { MiddlewareHandler } from "hono"\nexport const auth: MiddlewareHandler<Env> = async (c, next) => { await next() }`,
      "auth: framework:hono:middleware-definition high framework:hono:middleware-definition:MiddlewareHandler",
    ],
  ])("classifies one %s defines", async (_label, source, expected) => {
    expect(classifiedIn(await scanOf(source), "src/app.ts")).toEqual([expected])
  })
})

describe("scan — how sure a registration is", () => {
  it("is medium on an app the file imports, where it imports Hono", async () => {
    const ir = await scanOf(
      [
        `import type { Context } from "hono"`,
        `import { app } from "./app"`,
        `app.get("/me", (c: Context) => c.json({}))`,
      ].join("\n"),
      "src/me.ts",
    )
    expect(classifiedIn(ir, "src/me.ts")).toEqual([
      "app__get__$me__d0: framework:hono:route medium framework:hono:route:app.get framework:hono:method:GET framework:hono:path:/me",
    ])
  })

  it("is medium on an app the file imports, where its package depends on Hono", async () => {
    await workspace.writeSource(
      "package.json",
      JSON.stringify({ name: "api", dependencies: { hono: "^4.6.0" } }),
    )
    const ir = await scanOf(
      [`import { app } from "./app"`, `app.get("/me", (c) => c.json({}))`].join("\n"),
      "src/me.ts",
    )
    expect(classifiedIn(ir, "src/me.ts")).toEqual([
      "app__get__$me__d0: framework:hono:route medium framework:hono:route:app.get framework:hono:method:GET framework:hono:path:/me",
    ])
  })
})

describe("scan — what is not Hono's", () => {
  it.each([
    [
      "a registration in a file written against something else",
      [`import { app } from "./app"`, `app.get("/me", (c) => c.json({}))`],
    ],
    [
      "a name the module binds to something else",
      [`import "hono"`, `const cache = new Map()`, `cache.get("/me", fallback)`],
    ],
    [
      "an Express router in a file that also imports Hono",
      [
        `import type { Context } from "hono"`,
        `import express from "express"`,
        `const router = express.Router()`,
        `router.get("/me", (req, res) => res.json({}))`,
      ],
    ],
    [
      "a class of the same name another module exports",
      [`import { Hono } from "./hono"`, `const app = new Hono()`, `app.get("/me", show)`],
    ],
    [
      "a route method handed no handler",
      [`import { Hono } from "hono"`, `const app = new Hono()`, `app.get("/me")`],
    ],
  ])("leaves %s unclassified", async (_label, lines) => {
    const ir = await scanOf(lines.join("\n"), "src/other.ts")
    expect(classifiedIn(ir, "src/other.ts", "call")).toEqual([])
  })
})
