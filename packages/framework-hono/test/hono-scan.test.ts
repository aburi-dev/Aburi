import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWithoutWarnings } from "@aburi/test-harness"
import {
  classifiedIn as classifiedInFile,
  GENERATED_SOURCE_CONFIG,
  GENERATED_SOURCE_TEST,
  generatedRun,
  symbolById,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { Config, IR, Symbol as IRSymbol } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"
import { honoFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("hono-scan")

const lineup = { languages: [langTypescriptPlugin], frameworks: [honoFrameworkPlugin] }

const classifiedIn = (ir: IR, path: string, kind?: IRSymbol["kind"]) =>
  classifiedInFile(ir, path, "framework:hono:", kind)

async function scanOf(source: string, path = "src/app.ts", config: Config = {}): Promise<IR> {
  await workspace.writeSource(path, source)
  return scanWithoutWarnings(workspace.root, lineup, config)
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
      "app framework:hono:app high framework:hono:app:Hono framework:hono:base-path:/api framework:hono:entry:export-default",
      "app__get__$posts$Zid__d0 framework:hono:route high framework:hono:route:app.get framework:hono:method:GET framework:hono:path:/api/posts/:id",
      "app__notFound__missing__d0 framework:hono:not-found-handler high framework:hono:not-found-handler:app.notFound",
      "app__onError__d0 framework:hono:error-handler high framework:hono:error-handler:app.onError",
      "app__on__$posts$Zid__d0 framework:hono:route high framework:hono:route:app.on framework:hono:method:PUT framework:hono:method:DELETE framework:hono:path:/api/posts/:id",
      "app__post__$a__d0 framework:hono:route high framework:hono:route:app.post framework:hono:route:app.get framework:hono:method:GET framework:hono:method:POST",
      "app__route__$users__d0 framework:hono:mount high framework:hono:mount:app.route",
      "app__use_____d0 framework:hono:middleware high framework:hono:middleware:app.use",
    ])
  })

  it.each([
    ["app__use_____d0", ["cors()", "logger"]],
    ["app__get__$posts$Zid__d0", ["requireUser", 'requireRole("admin")']],
    ["app__on__$posts$Zid__d0", ["requireUser"]],
    // One Symbol holds both routes, so each name says which route it guards.
    ["app__post__$a__d0", ['"get /a" requireUser', '"post /b"']],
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
  const HEADER = [`import { Hono } from "hono"`, `function create() {}`]

  it.each([
    [
      "an app whose chain registers its routes",
      [`const books = new Hono().get("/", (c) => c.json([])).post("/", create)`],
      [
        "books framework:hono:app high framework:hono:app:Hono framework:hono:method:GET framework:hono:method:POST",
      ],
    ],
    [
      "a view of another app under a base path",
      [`const app = new Hono()`, `const v1 = app.basePath("/v1")`],
      [
        "app framework:hono:app high framework:hono:app:Hono",
        "v1 framework:hono:app high framework:hono:app:app.basePath framework:hono:base-path:/v1",
      ],
    ],
    [
      "the routes a chain on another app registers, kept for their type",
      [`const app = new Hono()`, `const route = app.get("/me", (c) => c.json({}))`],
      [
        "app framework:hono:app high framework:hono:app:Hono",
        "route framework:hono:route high framework:hono:route:app.get framework:hono:method:GET framework:hono:path:/me",
      ],
    ],
    [
      "an app a factory makes",
      [
        `import { createFactory } from "hono/factory"`,
        `const factory = createFactory()`,
        `const api = factory.createApp()`,
      ],
      ["api framework:hono:app high framework:hono:app:factory.createApp"],
    ],
    [
      "an app of a subclass of Hono's, whatever its own methods register",
      [
        `import { OpenAPIHono } from "@hono/zod-openapi"`,
        `const api = new OpenAPIHono().openapi(route, (c) => c.json({})).get("/health", ok)`,
        `api.use("*", cors())`,
      ],
      [
        "api framework:hono:app high framework:hono:app:OpenAPIHono framework:hono:method:GET",
        // `openapi` registers a route the scan does not read, so no one path stands for the app.
        "api__use_____d0 framework:hono:middleware high framework:hono:middleware:api.use",
      ],
    ],
    [
      "an app whose chain mounts another framework's",
      [`const app = new Hono().mount("/legacy", legacy.fetch)`, `app.get("/x", create)`],
      [
        "app framework:hono:app high framework:hono:app:Hono",
        "app__get__$x__d0 framework:hono:route high framework:hono:route:app.get framework:hono:method:GET framework:hono:path:/x",
      ],
    ],
    [
      "an app made under another name its import gives the class",
      [`import { Hono as App } from "hono"`, `const app = new App()`],
      ["app framework:hono:app high framework:hono:app:App"],
    ],
    [
      "an app made through a namespace",
      [`import * as hono from "hono"`, `const app = new hono.Hono()`],
      ["app framework:hono:app high framework:hono:app:hono.Hono"],
    ],
  ])("classifies %s", async (_label, lines, expected) => {
    const ir = await scanOf([...HEADER, ...lines].join("\n"))
    expect(classifiedIn(ir, "src/app.ts")).toEqual(expected)
  })

  it.each(["hono/tiny", "hono/quick"])("classifies an app the %s preset makes", async (preset) => {
    const ir = await scanOf(
      [`import { Hono } from "${preset}"`, `const app = new Hono()`].join("\n"),
    )
    expect(classifiedIn(ir, "src/app.ts")).toEqual([
      "app framework:hono:app high framework:hono:app:Hono",
    ])
  })

  it("leaves a const whose chain ends in a call that hands back no app unclassified", async () => {
    const ir = await scanOf(
      [
        ...HEADER,
        `const response = new Hono().get("/a", create).request("/a")`,
        `response.get("/b", create)`,
      ].join("\n"),
    )
    expect(classifiedIn(ir, "src/app.ts")).toEqual([])
  })
})

describe("scan — what a registration hands Hono", () => {
  const scanRoute = async (...lines: string[]) =>
    scanOf(
      [
        `import { Hono } from "hono"`,
        `import { createFactory } from "hono/factory"`,
        `import { composeHandlers, defineHandler } from "hono/handler"`,
        `import { ROUTES, USERS, requireUser, requireAdmin, guards } from "./shared"`,
        `const factory = createFactory()`,
        `const app = new Hono()`,
        ...lines,
        `export default app`,
      ].join("\n"),
    )
  const statement = (ir: IR) => {
    const [only, ...others] = ir.symbols.filter(
      (symbol) => symbol.kind === "call" && symbol.extKind !== null,
    )
    if (only === undefined || others.length > 0) throw new Error("expected one registration")
    return only
  }

  it.each([
    ["a member", `app.get(ROUTES.users, requireUser, list)`, ["requireUser"]],
    ["an imported name", `app.get(USERS, requireUser, list)`, ["requireUser"]],
    ["an imported name, to `use`", `app.use(USERS, requireUser)`, ["requireUser"]],
    ["a `let`", `let path = "/users"\napp.get(path, requireUser, list)`, ["requireUser"]],
  ])(
    "reads %s handed ahead of the handlers as a path the module does not spell",
    async (_label, line, middleware) => {
      const route = statement(await scanRoute(line, `function list() {}`))
      expect(route.middleware).toEqual(middleware)
      expect(route.routes).toBeUndefined()
    },
  )

  it.each([
    [
      "a function the module declares",
      `app.get(requireAuth, list)\nfunction requireAuth() {}`,
      ["requireAuth"],
    ],
    ["a name handed alone", `app.get(requireUser)`, []],
    [
      "a call",
      `app.get(requireRole("admin"), list)\nconst requireRole = (role: string) => role`,
      ['requireRole("admin")'],
    ],
  ])("reads %s handed first as a handler", async (_label, line, middleware) => {
    const route = statement(await scanRoute(line, `function list() {}`))
    expect(route.middleware ?? []).toEqual(middleware)
  })

  it.each([
    ["a factory's `createHandlers`", `...factory.createHandlers(requireAdmin, remove)`],
    ["`composeHandlers`", `composeHandlers(requireAdmin, remove)`],
    ["`defineHandler`", `defineHandler(requireAdmin, remove)`],
    [
      "`defineHandler` handed its options first",
      `defineHandler({ json: schema })(requireAdmin, remove)`,
    ],
    ["an array spread in place", `...[requireAdmin, remove]`],
  ])("registers what %s hands Hono one by one", async (_label, handlers) => {
    const route = statement(
      await scanRoute(`app.delete("/users/:id", ${handlers})`, `function remove() {}`),
    )
    expect(route.extKind).toBe("framework:hono:route")
    expect(route.middleware).toEqual(["requireAdmin"])
    expect(route.calls.map(({ target }) => target)).toEqual(
      expect.arrayContaining(["requireAdmin", "remove"]),
    )
  })

  it("names a spread it cannot see into among the middleware, as it may hold some", async () => {
    const route = statement(await scanRoute(`app.get("/admin", requireUser, ...guards)`))
    expect(route.middleware).toEqual(["requireUser", "...guards"])
    expect(route.routes).toEqual([{ protocol: "http", method: "GET", path: "/admin" }])
  })

  it.each([
    [
      "lower-case",
      `app.on("purge", "/cache", flush)`,
      [{ protocol: "http", method: "PURGE", path: "/cache" }],
    ],
    ["held in a name", `app.on(METHODS, "/cache", flush)\nconst METHODS = ["PURGE"]`, undefined],
  ])("reads the methods `on` is handed %s", async (_label, line, routes) => {
    const route = statement(await scanRoute(line, `function flush() {}`))
    expect(route.routes).toEqual(routes)
  })
})

describe("scan — a chain making several registrations", () => {
  it.each([
    [
      "routes at their paths",
      `app.get("/a", requireUser, list).get("/b", requireAdmin, audit, list)`,
      ['"get /a" requireUser', '"get /b" requireAdmin', '"get /b" audit'],
    ],
    [
      "`on` at each path for each method",
      `app.on(["PUT", "DELETE"], ["/a", "/b"], requireAdmin, list).get(list)`,
      [
        '"put /a" requireAdmin',
        '"delete /a" requireAdmin',
        '"put /b" requireAdmin',
        '"delete /b" requireAdmin',
        '"get /b"',
      ],
    ],
    [
      "`use` at the path it guards",
      `app.use("/admin/*", requireAdmin).get("/admin", list).use(audit)`,
      ['"use /admin/*" requireAdmin', '"get /admin"', '"use /*" audit'],
    ],
    [
      "a route at a path the chain does not show",
      `app.get(list).post(requireRole("user"), list)`,
      ['"get /<computed>"', '"post /<computed>" requireRole("user")'],
    ],
    [
      "routes behind the chain's own base path",
      `app.basePath("/v1").get("/a", requireUser, list).all("/b", list)`,
      ['"get /v1/a" requireUser', '"all /v1/b"'],
    ],
  ])("names the middleware of %s after each registration", async (_label, line, middleware) => {
    const ir = await scanOf(
      [
        `import { Hono } from "hono"`,
        `import { audit, requireAdmin, requireUser } from "./guards"`,
        `const app = new Hono()`,
        line,
        `function list() {}`,
        `function requireRole(role: string) { return role }`,
      ].join("\n"),
    )
    const [registration] = ir.symbols.filter((symbol) => symbol.kind === "call")
    expect(registration?.middleware).toEqual(middleware)
  })
})

describe("scan — a middleware definition", () => {
  it.each([
    [
      "createMiddleware",
      `import { createMiddleware } from "hono/factory"\nexport const auth = createMiddleware(async (c, next) => { await next() })`,
      "auth framework:hono:middleware-definition high framework:hono:middleware-definition:createMiddleware",
    ],
    [
      "a namespace's createMiddleware",
      `import * as f from "hono/factory"\nexport const auth = f.createMiddleware(async (c, next) => { await next() })`,
      "auth framework:hono:middleware-definition high framework:hono:middleware-definition:f.createMiddleware",
    ],
    [
      "a factory's createMiddleware",
      `import { createFactory } from "hono/factory"\nconst factory = createFactory<Env>()\nexport const auth = factory.createMiddleware(async (c, next) => { await next() })`,
      "auth framework:hono:middleware-definition high framework:hono:middleware-definition:factory.createMiddleware",
    ],
    [
      "a factory's defineMiddleware",
      `import { createFactory } from "hono/factory"\nconst factory = createFactory<Env>()\nexport const auth = factory.defineMiddleware(async (c, next) => { await next() })`,
      "auth framework:hono:middleware-definition high framework:hono:middleware-definition:factory.defineMiddleware",
    ],
    [
      "defineMiddleware",
      `import { defineMiddleware } from "hono/handler"\nexport const auth = defineMiddleware(async (c, next) => { await next() })`,
      "auth framework:hono:middleware-definition high framework:hono:middleware-definition:defineMiddleware",
    ],
    [
      "an annotation naming MiddlewareHandler",
      `import type { MiddlewareHandler } from "hono"\nexport const auth: MiddlewareHandler<Env> = async (c, next) => { await next() }`,
      "auth framework:hono:middleware-definition high framework:hono:middleware-definition:MiddlewareHandler",
    ],
  ])("classifies one %s defines", async (_label, source, expected) => {
    expect(classifiedIn(await scanOf(source), "src/app.ts")).toEqual([expected])
  })
})

describe("scan — how sure a registration is", () => {
  const imported = [`import { app } from "./app"`, `app.get("/me", (c) => c.json({}))`]
  const medium =
    "app__get__$me__d0 framework:hono:route medium framework:hono:route:app.get framework:hono:method:GET framework:hono:path:/me"

  it("is medium on an app the file imports, where it imports Hono", async () => {
    const ir = await scanOf(
      [`import type { Context } from "hono"`, ...imported].join("\n"),
      "src/me.ts",
    )
    expect(classifiedIn(ir, "src/me.ts")).toEqual([medium])
  })

  it.each([
    [{ hono: "^4.6.0" }, [], [medium]],
    [{ hono: "^4.6.0" }, [`import type { Request } from "express"`], []],
    [{ hono: "^4.6.0", express: "^5.0.0" }, [], []],
    [{ hono: "^4.6.0", express: "^5.0.0" }, [`import type { Context } from "hono"`], [medium]],
    [{ hono: "^4.6.0", fastify: "^5.0.0" }, [], []],
  ])(
    "reads an app the file imports in a package depending on %j, where the file imports %j",
    async (dependencies, extra, expected) => {
      await workspace.writeSource("package.json", JSON.stringify({ name: "api", dependencies }))
      const ir = await scanOf([...extra, ...imported].join("\n"), "src/me.ts")
      expect(classifiedIn(ir, "src/me.ts")).toEqual(expected)
    },
  )
})

describe("scan — what is not Hono's", () => {
  it.each([
    [
      "a registration in a file written against something else",
      [`import { app } from "./app"`, `app.get("/me", (c) => c.json({}))`],
    ],
    [
      "a chain on a view of an app the file imports, in a file written against something else",
      [`import { router } from "./r"`, `const v = router.get("/a", show)`, `v.post("/b", show)`],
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
      "what an import of another package binds, in a file that imports Hono",
      [
        `import type { Context } from "hono"`,
        `import chai from "chai"`,
        `import { marked } from "marked"`,
        `import i18n from "i18next"`,
        `chai.use(chaiAsPromised)`,
        `marked.use(highlight)`,
        `i18n.use(Backend)`,
        `i18n.onError(report)`,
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

describe("scan — an app beside a string joined from as many lines as generated code writes", () => {
  it("classifies the route", GENERATED_SOURCE_TEST, async () => {
    const ir = await scanOf(
      [
        `import { Hono } from "hono"`,
        `const SCHEMA = ${generatedRun(" + ", (i) => `"line ${i}\\n"`)}`,
        `const app = new Hono()`,
        `app.get("/schema", show)`,
      ].join("\n"),
      "src/app.ts",
      GENERATED_SOURCE_CONFIG,
    )

    expect(classifiedIn(ir, "src/app.ts", "call")).toHaveLength(1)
  })
})

describe("scan — a registration written with type arguments behind an `await` or a `void`", () => {
  const app = (statement: string) =>
    [
      `import { Hono } from "hono"`,
      `import { guard, h } from "./handlers"`,
      `const app = new Hono()`,
      statement,
      `export default app`,
    ].join("\n")

  it.each([
    ["an awaited route", `await app.get<Ctx>("/users", h)`],
    ["a `void` route", `void app.get<Ctx>("/users", h)`],
    ["an awaited chain of routes", `await app.get<Ctx>("/a", h).post("/b", h)`],
    ["an awaited middleware", `await app.use<E>("*", guard)`],
  ])("classifies %s as it does without them", async (_label, statement) => {
    const typed = classifiedIn(await scanOf(app(statement)), "src/app.ts", "call")
    const untyped = classifiedIn(
      await scanOf(app(statement.replaceAll(/<\w+>/g, ""))),
      "src/app.ts",
      "call",
    )
    expect(typed).toEqual(untyped)
    expect(typed).toHaveLength(1)
  })
})
