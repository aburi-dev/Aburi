import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { type ScanExtras, scanWithoutWarnings } from "@aburi/test-harness"
import {
  classifiedIn as classifiedInFile,
  component,
  languageId,
  routesServed,
  symbolNamed,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { koaFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("koa-scan")

const lineup = { languages: [langTypescriptPlugin], frameworks: [koaFrameworkPlugin] }

const code = (...lines: string[]) => `${lines.join("\n")}\n`

async function scanOf(files: Record<string, string>, extras: ScanExtras = {}): Promise<IR> {
  for (const [path, source] of Object.entries(files)) await workspace.writeSource(path, source)
  return scanWithoutWarnings(workspace.root, lineup, {}, extras)
}

/** `lines` of a module that makes an app and mounts a router of its own on it. */
const served = (...lines: string[]) =>
  code(
    'import Koa from "koa"',
    'import Router from "@koa/router"',
    'import compose from "koa-compose"',
    'import mount from "koa-mount"',
    'import { auth, list, log, show } from "./handlers"',
    "const app = new Koa()",
    ...lines,
  )

const HANDLERS = code(
  "export async function list(ctx) { ctx.body = await load() }",
  "export async function show(ctx) { ctx.body = await load(ctx.params.id) }",
  "export async function auth(ctx, next) { await next() }",
  "export const log = async (ctx, next) => { await next() }",
)

const routesOf = async (...lines: string[]) =>
  routesServed(await scanOf({ "app.ts": served(...lines), "handlers.ts": HANDLERS })).map((route) =>
    route.split(" ").slice(0, 2).join(" "),
  )

const classifiedIn = (ir: IR, path: string) => classifiedInFile(ir, path, "framework:koa:")

const middlewareOf = (ir: IR, name: string) => symbolNamed({ ir }, name).middleware

const usesKoa = (...others: string[]): ScanExtras => ({
  components: [
    component({
      id: "shop",
      name: "shop",
      roots: ["."],
      languages: [languageId("ts")],
      frameworks: ["koa", ...others],
    }),
  ],
})

describe("scan — what a Koa module registers", () => {
  it("classifies apps, routers, what is registered on them and what registers it", async () => {
    const ir = await scanOf({
      "app.ts": served(
        "const router = new Router()",
        'router.get("/orders", auth, list)',
        "router.use(auth)",
        "app.use(log)",
        "app.use(router.routes()).use(router.allowedMethods())",
        "export const guards = compose([log, auth])",
        "export const routes = compose([auth, router.routes()])",
        "export function setup(target: Koa) { target.use(log) }",
        "export const own: Koa.Middleware = async (ctx, next) => { await next() }",
        "export async function typed(ctx: Koa.Context, next: Koa.Next) { await next() }",
        "export async function plain(ctx: Koa.Context) { ctx.body = 1 }",
        "export class Guards { async signedIn(ctx: Koa.Context, next: Koa.Next) { await next() } }",
        "export const checked: Koa.Middleware = compose([log, auth])",
        "app.listen(3000)",
      ),
      "handlers.ts": HANDLERS,
    })

    expect(classifiedIn(ir, "app.ts").toSorted()).toMatchInlineSnapshot(`
      [
        "Guards.signedIn framework:koa:middleware-definition high framework:koa:middleware-definition:Koa.Context",
        "app framework:koa:app high framework:koa:app:Koa",
        "app__use__log__d0 framework:koa:middleware high framework:koa:middleware:app.use",
        "app__use__router_allowedMethods__d0 framework:koa:mount high framework:koa:mount:app.use",
        "checked framework:koa:middleware-definition high framework:koa:middleware-definition:compose",
        "guards framework:koa:middleware-definition high framework:koa:middleware-definition:compose",
        "own framework:koa:middleware-definition high framework:koa:middleware-definition:Koa.Middleware",
        "router framework:koa:router high framework:koa:router:Router",
        "router__get__$orders__d0 framework:koa:route high framework:koa:route:router.get",
        "router__use__auth__d0 framework:koa:middleware high framework:koa:middleware:router.use",
        "routes framework:koa:mount high framework:koa:mount:compose",
        "setup framework:koa:registrar high framework:koa:registrar:Koa",
        "typed framework:koa:middleware-definition high framework:koa:middleware-definition:Koa.Context",
      ]
    `)
  })

  it.each([
    ["a default import", 'import Koa from "koa"\nconst app = new Koa()'],
    ["a namespace import", 'import * as Koa from "koa"\nconst app = new Koa()'],
    ["a required module", 'const Koa = require("koa")\nconst app = new Koa()'],
    ["a call handed one in place", 'const app = websocket(new (require("koa"))())'],
    ["an assignment", 'const Koa = require("koa")\nconst app = module.exports = new Koa()'],
  ])("reads the app %s makes", async (_, made) => {
    const ir = await scanOf({
      "app.ts": code(
        'const router = require("koa-router")()',
        made,
        'router.get("/orders", (ctx) => { ctx.body = 1 })',
        "app.use(router.routes())",
      ),
    })

    expect(routesServed(ir)).toEqual(["GET /orders router__get__$orders__d0"])
  })

  it.each([
    ["the router's default export", 'import Router from "@koa/router"\nconst r = new Router()'],
    ["its named export", 'import { Router as R } from "@koa/router"\nconst r = new R()'],
    ["a destructured one", 'const { Router } = require("@koa/router")\nconst r = new Router()'],
    ["the older package", 'const Router = require("koa-router")\nconst r = Router()'],
    ["a module called in place", 'const r = require("koa-router")()'],
    ["a chain", 'import Router from "koa-router"\nconst r = new Router().use(log)'],
  ])("reads a router made from %s", async (_, made) => {
    const ir = await scanOf({
      "app.ts": code(
        'import Koa from "koa"',
        made,
        'r.get("/orders", list)',
        "new Koa().use(r.routes()).listen(1)",
      ),
    })

    expect(symbolNamed({ ir }, "r").extKind).toBe("framework:koa:router")
    expect(symbolNamed({ ir }, "r__get__$orders__d0").extKind).toBe("framework:koa:route")
  })

  it("leaves another router's calls, and those of what is no router, alone", async () => {
    const ir = await scanOf(
      {
        "server.ts": code(
          'import express from "express"',
          "const app = express()",
          'app.get("/orders", list)',
        ),
        "client.ts": code(
          'import axios from "axios"',
          'import { cache } from "./cache"',
          'import { setup } from "./i18n"',
          "const local = { get() {} }",
          'axios.get("/orders", options)',
          'cache.get("orders", options)',
          "setup.use(plugin)",
          'local.get("/orders", options)',
        ),
        "vue.ts": code(
          'import { createApp } from "vue"',
          "const app = createApp(Root)",
          "app.use(plugin)",
        ),
      },
      usesKoa(),
    )

    for (const path of ["server.ts", "client.ts", "vue.ts"]) {
      expect(classifiedIn(ir, path)).toEqual([])
    }
  })

  it.each([
    [["koa"], ["framework:koa:middleware"]],
    [["koa", "express"], []],
  ])("reads an imported app's registrations in a package of %j", async (frameworks, found) => {
    const ir = await scanOf(
      { "routes.js": code('const app = require("./app")', "app.use(logger)") },
      usesKoa(...frameworks.slice(1)),
    )

    expect(classifiedIn(ir, "routes.js").map((line) => line.split(" ")[1])).toEqual(found)
  })
})

describe("scan — the routes of a Koa module", () => {
  it.each([
    ["a method", 'router.get("/orders", list)', ["GET /orders"]],
    ["the older name of delete", 'router.del("/orders/:id", list)', ["DELETE /orders/{id}"]],
    [
      "that name behind the route's own",
      'router.del("order.remove", "/orders/:id", auth, list)',
      ["DELETE /orders/{id}"],
    ],
    [
      "that name at a path put together",
      `const B = "/api"\nrouter.del(\`\${B}/a\`, list)\nrouter.del(B + "/b", list)`,
      ["DELETE /api/a", "DELETE /api/b"],
    ],
    ["every method", 'router.all("/orders", list)', ["* /orders"]],
    ["a chain", 'router.get("/a", list).post("/b", list)', ["GET /a", "POST /b"]],
    ["a name ahead of the path", 'router.get("orders", "/orders", auth, list)', ["GET /orders"]],
    ["a list of paths", 'router.get(["/a", "/b"], list)', ["GET /a", "GET /b"]],
    [
      "register",
      'router.register("/orders", ["get", "post"], [auth, list])',
      ["GET /orders", "POST /orders"],
    ],
    ["a redirect", 'router.redirect("/login", "/sign-in")', ["* /login"]],
    ["an optional parameter", 'router.get("/a/:b?", list)', ["GET /a", "GET /a/{b}"]],
    ["an optional group", 'router.get("/a{/:b}", list)', ["GET /a", "GET /a/{b}"]],
    ["a wildcard", 'router.get("/files/*path", list)', ["GET /files/{path}/{...}"]],
    ["the older wildcard", 'router.get("/files/(.*)", list)', ["GET /files/{...}"]],
    ["a repeated parameter", 'router.get("/files/:path+", list)', ["GET /files/{path}/{...}"]],
    ["one that may be left out", 'router.get("/files/:path*", list)', ["GET /files/{path...}"]],
    ["a path a constant holds", 'const P = "/orders"\nrouter.get(P, list)', ["GET /orders"]],
    [
      "a path put together",
      'const B = "/api"\nconst A = B + "/v2"\nrouter.get(A + "/orders", list)',
      ["GET /api/v2/orders"],
    ],
    ["a base the file does not say", 'router.get(env.BASE + "/a", list)', ["GET */a"]],
    ["a template", `const B = "/api"\nrouter.get(\`\${B}/a\`, list)`, ["GET /api/a"]],
    ["a path the file does not say", "router.get(env.PATH, list)", []],
    ["a path of a pattern", "router.get(/^x/, list)", []],
    ["a narrowed parameter", 'router.get("/a/:id(\\\\d+)", list)', []],
  ])("reads the route of %s", async (_, line, routes) => {
    expect(await routesOf("const router = new Router()", line, "app.use(router.routes())")).toEqual(
      routes,
    )
  })

  it.each([
    ["its options", 'const router = new Router({ prefix: "/api" })', ["GET /api/a"]],
    ["a constant", 'const prefix = "/api"\nconst router = new Router({ prefix })', ["GET /api/a"]],
    ["prefix()", 'const router = new Router()\nrouter.prefix("/api")', ["GET /api/a"]],
    [
      "prefix() in place of its options'",
      'const router = new Router({ prefix: "/old" })\nrouter.prefix("/api")',
      ["GET /api/a"],
    ],
    ["a chained prefix()", 'const router = new Router().prefix("/api")', ["GET /api/a"]],
    ["options of another module", "const router = new Router(options)", ["GET */a"]],
    ["options with no prefix", "const router = new Router({ strict: true })", ["GET /a"]],
    ["a quoted key", 'const router = new Router({ "prefix": "/api" })', ["GET /api/a"]],
    ["a computed key", "const router = new Router({ [key]: '/api' })", ["GET */a"]],
  ])("puts a router's routes under the prefix of %s", async (_, made, routes) => {
    expect(await routesOf(made, 'router.get("/a", list)', "app.use(router.routes())")).toEqual(
      routes,
    )
  })

  it.each([
    ["routes()", "app.use(router.routes())", ["GET /a"]],
    ["middleware()", "app.use(router.middleware())", ["GET /a"]],
    ["another name for the router", "const r = router\napp.use(r.routes())", ["GET /a"]],
    ["koa-mount", 'app.use(mount("/v1", router.routes()))', ["GET /v1/a"]],
    ["koa-mount with no path", "app.use(mount(router.routes()))", ["GET /a"]],
    ["koa-compose", "app.use(compose([auth, router.routes()]))", ["GET /a"]],
    [
      "an app of its own",
      'const api = new Koa()\napi.use(router.routes())\napp.use(mount("/api", api))',
      ["GET /api/a"],
    ],
    [
      "a router it is nested in",
      'const all = new Router({ prefix: "/x" })\nall.use("/y", router.routes(), router.allowedMethods())\napp.use(all.routes())',
      ["GET /x/y/a"],
    ],
    [
      "several paths of one",
      'const all = new Router()\nall.use(["/x", "/y"], router.routes())\napp.use(all.routes())',
      ["GET /x/a", "GET /y/a"],
    ],
    ["a const", "const routes = router.routes()\napp.use(routes)", ["GET /a"]],
    [
      "a const typed as a middleware",
      "const routes: Koa.Middleware = compose([auth, router.routes()])\napp.use(routes)",
      ["GET /a"],
    ],
    [
      "a router made in place",
      'app.use(new Router({ prefix: "/v1" }).get("/b", list).use(router.routes()).routes())',
      ["GET /v1/a", "GET /v1/b"],
    ],
    ["nothing", "", ["GET */a"]],
  ])("serves a router's routes where %s mounts it", async (_, mounted, routes) => {
    expect(
      await routesOf("const router = new Router()", 'router.get("/a", list)', mounted),
    ).toEqual(routes)
  })

  it("follows a router into the module that mounts it", async () => {
    const router = (...lines: string[]) =>
      code('const Router = require("koa-router")', "const router = new Router()", ...lines)
    const ir = await scanOf({
      "app.js": code(
        'const Koa = require("koa")',
        'const combine = require("koa-combine-routers")',
        'const users = require("./users")',
        'const { pets } = require("./pets")',
        "const app = new Koa()",
        "app.use(users.routes())",
        "app.use(combine([pets])())",
        'app.use(require("./files").routes())',
        'app.use(require("./all").default)',
        'app.use(require("./made")())',
      ),
      "users.js": router('router.get("/users", list)', "module.exports = router"),
      "pets.js": code(
        'const Router = require("koa-router")',
        "const pets = new Router()",
        'pets.get("/pets", list)',
        "exports.pets = pets",
      ),
      "files.js": router('router.get("/files", list)', "module.exports = router"),
      "all.ts": code(
        'import Router from "@koa/router"',
        "const router = new Router()",
        'router.get("/all", list)',
        "export default router.routes()",
      ),
      "made.js": router('router.get("/made", list)', "module.exports = () => router.routes()"),
    })

    expect(routesServed(ir).map((route) => route.split(" ")[1])).toEqual([
      "/all",
      "/files",
      "/made",
      "/pets",
      "/users",
    ])
  })

  it("reads koa-route's middleware as the routes they answer", async () => {
    const ir = await scanOf({
      "app.js": code(
        'const _ = require("koa-route")',
        'const Koa = require("koa")',
        "const app = new Koa()",
        'app.use(_.get("/pets", list))',
        'app.use(_.post("/pets/:name", (ctx, name) => { ctx.body = name }))',
      ),
    })

    expect(routesServed(ir).map((route) => route.split(" ").slice(0, 2).join(" "))).toEqual([
      "GET /pets",
      "POST /pets/{name}",
    ])
  })
})

describe("scan — what a function registers", () => {
  const routesIn = async (...lines: string[]) =>
    routesServed(
      await scanOf({
        "app.ts": served(...lines),
        "handlers.ts": HANDLERS,
        "routes.ts": code(
          'import Router from "@koa/router"',
          "const router = new Router()",
          'router.get("/r", (ctx) => { ctx.body = 1 })',
          "export default router",
        ),
      }),
    )

  it.each([
    [
      "the app it is handed",
      [
        "setup(app)",
        "function setup(target: Koa) {",
        '  const router = new Router({ prefix: "/x" })',
        '  router.get("/a", list)',
        "  target.use(router.routes())",
        "}",
      ],
      ["GET /x/a list"],
    ],
    [
      "the router it is handed",
      [
        "const router = new Router()",
        "setup(router)",
        'app.use(mount("/v1", router.routes()))',
        'function setup(router: Router) { router.get("/a", (ctx) => { ctx.body = 1 }) }',
      ],
      ["GET /v1/a setup"],
    ],
    [
      "a router it gives back",
      [
        "app.use(makeRouter().routes())",
        "function makeRouter() {",
        "  const router = new Router()",
        '  return router.get("/a", list)',
        "}",
      ],
      ["GET /a list"],
    ],
    [
      "a router it gives the routes of",
      [
        "app.use(makeRoutes())",
        'const makeRoutes = () => new Router({ prefix: "/x" }).get("/a", list).routes()',
      ],
      ["GET /x/a list"],
    ],
    [
      "an app it makes",
      [
        "export function createApp() {",
        "  const own = new Koa()",
        "  const v1 = new Router()",
        "  const all = new Router()",
        '  v1.get("/a", list)',
        '  all.use("/v1", v1.routes())',
        "  own.use(all.routes())",
        "  return own",
        "}",
      ],
      ["GET /v1/a list"],
    ],
    [
      "the module's app",
      ["export async function start() {", '  app.use(mount("/m", routes.routes()))', "}"],
      ["GET /m/r router__get__$r__d0"],
    ],
    [
      "a router it mounts nowhere",
      [
        "export function build() {",
        "  const router = new Router()",
        '  router.get("/a", list)',
        "  return { router }",
        "}",
      ],
      ["GET */a list"],
    ],
    [
      "routers mounted on each other",
      [
        "export function build() {",
        "  const a = new Router()",
        "  const b = new Router()",
        '  a.get("/a", list).use(b.routes())',
        "  b.use(a.routes())",
        "}",
      ],
      ["GET */a list"],
    ],
    [
      "a router it is handed beside the app it mounts it on",
      [
        "function setup(router: Router, target: Koa) {",
        '  router.get("/both", auth, list)',
        "  target.use(auth)",
        '  target.use(mount("/v1", router.routes()))',
        "}",
        "setup(own, app)",
      ],
      ["GET /v1/both list"],
    ],
    [
      "routers it is handed and mounts nowhere",
      [
        "export function setup(users: Router, admin: Router) {",
        '  users.get("/a", list)',
        '  admin.get("/b", list)',
        "}",
      ],
      ["GET */a list", "GET */b list"],
    ],
    [
      "a router it is handed in an object",
      [
        "const router = new Router()",
        "setup({ router })",
        "named({ api: router })",
        'app.use(mount("/v1", router.routes()))',
        'function setup({ router }) { router.get("/a", list) }',
        'function named({ api: r }: { api: Router }) { r.get("/b", list) }',
      ],
      ["GET /v1/a list", "GET /v1/b list"],
    ],
    [
      "what it makes in a block of its own",
      [
        "export async function start() {",
        "  try {",
        "    const own = new Koa()",
        '    const router = new Router({ prefix: "/tried" })',
        '    router.get("/a", auth, list)',
        "    own.use(router.routes())",
        "  } catch (error) { report(error) }",
        "}",
      ],
      ["GET /tried/a list"],
    ],
    [
      "routers of one name in two of its blocks",
      [
        "export function setup(target: Koa, isAdmin) {",
        "  if (isAdmin) {",
        '    const router = new Router({ prefix: "/admin" })',
        '    router.get("/a", list)',
        "    target.use(router.routes())",
        "  } else {",
        '    const router = new Router({ prefix: "/plain" })',
        '    router.get("/b", list)',
        "    target.use(router.routes())",
        "  }",
        "}",
      ],
      ["GET */a list", "GET */b list"],
    ],
    [
      "a class's or an object's method",
      [
        "export class Users {",
        "  register(router: Router) {",
        '    router.get("/a", auth, list)',
        "  }",
        "}",
        "export const pets = {",
        "  register(target: Koa) {",
        '    target.use(new Router().get("/b", list).routes())',
        "  },",
        "}",
      ],
      ["GET */a list", "GET */b list"],
    ],
  ])("places the routes of %s", async (_, lines, routes) => {
    const all = await routesIn('import routes from "./routes"', ...lines)

    expect(all.filter((route) => !route.startsWith("GET */r"))).toEqual(routes)
  })

  it.each([
    ["a condition", "if (isDev) app.use(router.routes())", "/a"],
    ["a loop", "for (const each of [router]) app.use(router.routes())", "/a"],
    [
      "a block that makes the app",
      "try {\n  const own = new Koa()\n  own.use(router.routes())\n} catch {}",
      "/a",
    ],
    [
      "a function called in place",
      ";(async () => {\n  await connect()\n  app.use(router.routes())\n})()",
      "/a",
    ],
    [
      "a function handed on",
      'connect().then(() => {\n  const own = new Koa()\n  own.use(mount("/v1", router.routes()))\n})',
      "/v1/a",
    ],
    ["a function handed what is no name", "each((app) => app.use(router.routes()))", "*/a"],
  ])("reads what a module registers in %s", async (_, line, path) => {
    const all = await routesIn("const router = new Router()", 'router.get("/a", list)', line)

    expect(all).toContain(`GET ${path} router__get__$a__d0`)
  })

  it("puts the routes a module's own block registers where the block does", async () => {
    const all = await routesIn(
      "if (isDev) {",
      '  const dev = new Router({ prefix: "/dev" })',
      '  dev.get("/a", auth, list)',
      "  app.use(dev.routes())",
      "}",
    )

    expect(all.filter((route) => !route.startsWith("GET */r"))).toEqual(["GET /dev/a list"])
  })

  it("hands an app on from one function to the next, across modules", async () => {
    const ir = await scanOf(
      {
        "app.js": code(
          'const Koa = require("koa")',
          "const app = new Koa()",
          'require("./setup")(app)',
        ),
        "setup.js": code(
          'const routes = require("./routes")',
          "module.exports = (app) => {",
          "  routes.register(app)",
          "}",
        ),
        "routes.js": code(
          'const { list } = require("./handlers")',
          'const Router = require("koa-router")',
          "exports.register = (app) => {",
          "  const router = new Router()",
          '  router.get("/a", list)',
          "  app.use(router.routes())",
          "}",
        ),
        "handlers.js": "exports.list = async (ctx) => { ctx.body = 1 }\n",
      },
      usesKoa(),
    )

    expect(routesServed(ir)).toEqual(["GET /a exports.list"])
  })

  it("reads the parameters its types, their names or their routes say are Koa's", async () => {
    const ir = await scanOf(
      {
        "typed.ts": code(
          'import type Koa from "koa"',
          'import type { Router } from "@koa/router"',
          "export function byApp(a: Koa) { a.use(auth) }",
          'export function byRouter(r: Router) { r.get("/a", list) }',
          'export function byOther(r: Other) { r.get("/a", list) }',
        ),
        "untyped.js": code(
          "exports.named = (app) => { app.use(auth) }",
          'exports.routes = (r) => { r.get("/a", list) }',
          'exports.reads = (cache) => { cache.get("a", list) }',
          "exports.plugs = (vm) => { vm.use(auth) }",
          'exports.wraps = (r) => { r.get("/a", wrap(async (ctx) => { ctx.body = 1 })) }',
          'exports.members = (r) => { const users = new Users(); r.get("/a", users.list) }',
        ),
        "imported.js": code(
          'const { list } = require("./handlers")',
          'const api = require("./api")',
          'exports.adds = () => { api.get("/a", list) }',
        ),
      },
      usesKoa(),
    )

    expect(
      ["typed.ts", "untyped.js", "imported.js"]
        .flatMap((path) => classifiedIn(ir, path))
        .toSorted(),
    ).toMatchInlineSnapshot(`
      [
        "byApp framework:koa:registrar high framework:koa:registrar:Koa",
        "byRouter framework:koa:registrar high framework:koa:registrar:Router",
        "exports.adds framework:koa:registrar medium framework:koa:registrar:registers-on-module",
        "exports.members framework:koa:registrar medium framework:koa:registrar:registers-on-parameter",
        "exports.named framework:koa:registrar medium framework:koa:registrar:registers-on-parameter",
        "exports.routes framework:koa:registrar medium framework:koa:registrar:registers-on-parameter",
        "exports.wraps framework:koa:registrar medium framework:koa:registrar:registers-on-parameter",
      ]
    `)
  })

  it("reads no request a client makes as a route", async () => {
    const ir = await scanOf(
      {
        "client.ts": code(
          'import type Koa from "koa"',
          'import { api } from "./api"',
          'const DEFAULTS = { headers: { accept: "json" } }',
          'export const byOptions = (http, config) => http.get("/a", config)',
          'export const byMember = (http, config) => http.get("/a", config.options)',
          'export const byDefaults = (http) => http.get("/a", DEFAULTS)',
          'export const byMade = (http, user) => http.post("/a", toBody(user))',
          'export const byMapped = (http, items) => http.post("/a", items.map((item) => item.id))',
          "export async function byImported(ctx: Koa.Context) {",
          "  const payload = await read(ctx)",
          '  await api.post("/a", payload)',
          "}",
          'export class Client { list(http) { return http.get("/a", this.options) } }',
        ),
      },
      usesKoa(),
    )

    expect(classifiedIn(ir, "client.ts")).toEqual([])
    expect(routesServed(ir)).toEqual([])
  })
})

describe("scan — what runs ahead of a Koa handler", () => {
  it("names each middleware, behind its route where a Symbol registers several", async () => {
    const ir = await scanOf({
      "app.ts": served(
        "const router = new Router()",
        'router.get("/one", auth, log, list)',
        'router.get("/two", auth, list).post("/two", list)',
        "router.use(auth, log)",
        'router.use("/admin", auth)',
        'app.use(mount("/static", serve("public")))',
        "app.use(log)",
        "app.use(async (ctx, next) => { await next() })",
        "export function setup(target: Koa) {",
        '  const inner = new Router({ prefix: "/x" })',
        '  inner.get("/a/:id", auth, show)',
        "  target.use(log).use(inner.routes())",
        "}",
      ),
      "handlers.ts": HANDLERS,
    })
    const named = ir.symbols.flatMap(({ name, middleware }) =>
      middleware === undefined ? [] : [`${name}: ${middleware.join(" | ")}`],
    )

    expect(named.toSorted()).toMatchInlineSnapshot(`
      [
        "app__use__log__d0: log",
        "app__use__mount__d0: "use /static" serve("public")",
        "router__get__$one__d0: auth | log",
        "router__post__$two__d0: "get /two" auth | "post /two"",
        "router__use__$admin__d0: "use /admin" auth",
        "router__use__auth$log__d0: auth | log",
        "setup: "get /x/a/:id" auth | "use /" log",
      ]
    `)
  })

  it("calls what it is handed to run", async () => {
    const ir = await scanOf({
      "app.ts": served(
        "const router = new Router()",
        'router.get("/one", auth, list)',
        "app.use(log)",
        "export function setup(target: Koa) {",
        "  const local = async (ctx, next) => { await next() }",
        "  target.use(local).use(auth)",
        "}",
      ),
      "handlers.ts": HANDLERS,
    })
    const calledBy = (name: string) =>
      symbolNamed({ ir }, name)
        .calls.filter(({ resolved }) => resolved !== null)
        .map(({ target }) => target)

    expect(calledBy("router__get__$one__d0")).toEqual(["auth", "list"])
    expect(calledBy("app__use__log__d0")).toEqual(["log"])
    expect(calledBy("setup")).toEqual(["auth"])
    expect(middlewareOf(ir, "setup")).toEqual(['"use /" local', '"use /" auth'])
  })
})
