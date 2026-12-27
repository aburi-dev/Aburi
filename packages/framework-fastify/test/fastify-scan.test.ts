import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith, scanWithoutWarnings } from "@aburi/test-harness"
import { frameworkEntries, httpRoute, symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { fastifyFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("fastify-scan")

const lineup = { languages: [langTypescriptPlugin], frameworks: [fastifyFrameworkPlugin] }

const scanWorkspace = () => scanWith(workspace.root, lineup)

interface Read {
  readonly extKind: string | null
  readonly confidence: string | null
  readonly derivedBy: readonly string[]
  readonly middleware: readonly string[]
  readonly calls: readonly string[]
}

/** What the plugin made of a Symbol: its role, its entries and what it adds. */
function readOf(symbol: IRSymbol): Read {
  return {
    extKind: symbol.extKind,
    confidence: symbol.extKind === null ? null : symbol.confidence,
    derivedBy: frameworkEntries(symbol, "framework:fastify:"),
    middleware: symbol.middleware ?? [],
    calls: symbol.calls.map(({ target, line }) => `${target}@${line}`),
  }
}

async function scanOf(path: string, source: string) {
  await workspace.writeSource(path, source)
  const result = await scanWorkspace()
  return (name: string): Read => readOf(symbolNamed(result, name))
}

describe("scan — a Fastify server written at the top of its module", () => {
  const SERVER = [
    'import Fastify from "fastify"',
    'import { audit, authenticate, rateLimit, requireAdmin } from "./guards"',
    'import { createOrder, getUser, listUsers, notFound } from "./handlers"',
    'import users from "./users"',
    "",
    "const app = Fastify({ logger: true })",
    'app.addHook("onRequest", authenticate)',
    'app.addHook("onResponse", audit)',
    'app.get("/users", listUsers)',
    'app.get("/users/:id", { preHandler: [requireAdmin], schema: { response: R, params: P, tags: T } }, getUser)',
    'app.route({ method: ["GET", "HEAD"], url: "/health", handler: async () => ({ ok: true }) })',
    'app.register(users, { prefix: "/users" })',
    "app.register(async (child) => {",
    '  child.addHook("preHandler", requireAdmin)',
    '  child.post("/orders", createOrder)',
    '}, { prefix: "/v1" })',
    "app.setErrorHandler(async (error, request, reply) => reply.send(error))",
    "app.setNotFoundHandler({ preHandler: rateLimit }, notFound)",
    "await app.listen({ port: 3000 })",
    "",
  ].join("\n")

  it("classifies the instance its factory makes", async () => {
    const symbol = await scanOf("src/server.ts", SERVER)

    expect(symbol("app")).toMatchObject({
      extKind: "framework:fastify:instance",
      confidence: "high",
      derivedBy: ["framework:fastify:instance:Fastify"],
    })
  })

  it("names each route's hooks as its middleware, the instance's ahead of the route's own in each phase", async () => {
    const symbol = await scanOf("src/server.ts", SERVER)

    expect(symbol("app__get__$users__d0")).toEqual({
      extKind: "framework:fastify:route",
      confidence: "high",
      derivedBy: ["framework:fastify:route:app.get"],
      middleware: ["authenticate"],
      calls: ["authenticate@7", "audit@8", "app.get@9", "listUsers@9"],
    })
    expect(symbol("app__get__$users$Zid__d0")).toMatchObject({
      derivedBy: ["framework:fastify:route:app.get", "schema:params,response"],
      middleware: ["authenticate", "requireAdmin"],
      calls: ["authenticate@7", "audit@8", "app.get@10", "requireAdmin@10", "getUser@10"],
    })
  })

  it("names each method of a route() under its method and path", async () => {
    const symbol = await scanOf("src/server.ts", SERVER)

    expect(symbol("app__route__d0")).toMatchObject({
      extKind: "framework:fastify:route",
      derivedBy: ["framework:fastify:route:app.route"],
      middleware: ['"get /health" authenticate', '"head /health" authenticate'],
    })
  })

  it("reads a plugin written in place as the routes it serves under its prefix, with the hooks it inherits", async () => {
    const symbol = await scanOf("src/server.ts", SERVER)

    expect(symbol("app__register__users__d0")).toEqual({
      extKind: "framework:fastify:register",
      confidence: "high",
      derivedBy: ["framework:fastify:register:app.register", "prefix:/users"],
      middleware: ['"register /users" users'],
      calls: ["app.register@12", "users@12"],
    })
    expect(symbol("app__register__d0")).toEqual({
      extKind: "framework:fastify:plugin",
      confidence: "high",
      derivedBy: ["framework:fastify:plugin:app.register", "prefix:/v1"],
      middleware: ['"post /v1/orders" authenticate', '"post /v1/orders" requireAdmin'],
      calls: [
        "authenticate@7",
        "audit@8",
        "child.addHook@14",
        "requireAdmin@14",
        "child.post@15",
        "createOrder@15",
      ],
    })
  })

  it("classifies its hooks and its error and not-found handlers", async () => {
    const symbol = await scanOf("src/server.ts", SERVER)

    expect(symbol("app__addHook__onRequest__d0")).toMatchObject({
      extKind: "framework:fastify:hook",
      derivedBy: ["framework:fastify:hook:app.addHook", "hook:onRequest"],
      middleware: [],
      calls: ["app.addHook@7", "authenticate@7"],
    })
    expect(symbol("app__setErrorHandler__d0").extKind).toBe("framework:fastify:error-handler")
    expect(symbol("app__setNotFoundHandler__notFound__d0")).toMatchObject({
      extKind: "framework:fastify:not-found-handler",
      middleware: ["authenticate", "rateLimit"],
      calls: [
        "authenticate@7",
        "audit@8",
        "app.setNotFoundHandler@18",
        "rateLimit@18",
        "notFound@18",
      ],
    })
    expect(symbol("app__listen__d0").extKind).toBeNull()
  })
})

describe("scan — a plugin function", () => {
  it("names every route it serves, a plugin it registers in place included, by method and path", async () => {
    const symbol = await scanOf(
      "src/routes/users.ts",
      [
        'import type { FastifyPluginAsync } from "fastify"',
        "",
        "const users: FastifyPluginAsync = async (fastify) => {",
        '  fastify.addHook("preHandler", fastify.authenticate)',
        '  fastify.get("/", list)',
        '  fastify.get("/:id", { onRequest: [limit] }, show)',
        "  await fastify.register(async (admin) => {",
        '    admin.addHook("onRequest", requireAdmin)',
        '    admin.delete("/:id", remove)',
        '  }, { prefix: "/admin" })',
        "}",
        "export default users",
        "",
      ].join("\n"),
    )

    expect(symbol("users")).toEqual({
      extKind: "framework:fastify:plugin",
      confidence: "high",
      derivedBy: ["framework:fastify:plugin:FastifyPluginAsync"],
      middleware: [
        '"get /" fastify.authenticate',
        '"get /:id" limit',
        '"get /:id" fastify.authenticate',
        '"delete /admin/:id" requireAdmin',
        '"delete /admin/:id" fastify.authenticate',
      ],
      calls: [
        "fastify.addHook@4",
        "fastify.authenticate@4",
        "fastify.get@5",
        "list@5",
        "fastify.get@6",
        "limit@6",
        "show@6",
        "fastify.register@7",
        "admin.addHook@8",
        "requireAdmin@8",
        "admin.delete@9",
        "remove@9",
      ],
    })
  })

  it.each([
    [
      "wrapped by fastify-plugin",
      [
        'import fp from "fastify-plugin"',
        "export default fp(async (fastify) => {",
        '  fastify.addHook("onRequest", verify)',
        '  fastify.get("/me", me)',
        '}, { name: "auth" })',
      ],
      "<default>",
      "framework:fastify:plugin:fastify-plugin",
      "high",
    ],
    [
      "whose instance is typed",
      [
        'import type { FastifyInstance } from "fastify"',
        "export async function routes(app: FastifyInstance) {",
        '  app.addHook("onRequest", verify)',
        '  app.get("/me", me)',
        "}",
      ],
      "routes",
      "framework:fastify:plugin:FastifyInstance",
      "high",
    ],
    [
      "written in JavaScript with no import, its instance named as Fastify's documentation names it",
      [
        "async function routes(fastify, options) {",
        '  fastify.addHook("onRequest", verify)',
        '  fastify.get("/me", me)',
        "}",
        "module.exports = routes",
      ],
      "routes",
      "framework:fastify:plugin:registers-on-parameter",
      "medium",
    ],
    [
      "whose instance is typed through an import type",
      [
        'import "fastify"',
        'export async function routes(app: import("fastify").FastifyInstance) {',
        '  app.addHook("onRequest", verify)',
        '  app.get("/me", me)',
        "}",
      ],
      "routes",
      "framework:fastify:plugin:registers-on-parameter",
      "medium",
    ],
    [
      "whose instance is typed with an alias named for Fastify",
      [
        'import type { FastifyTypebox } from "./types"',
        'import "fastify"',
        "export async function routes(app: FastifyTypebox) {",
        '  app.addHook("onRequest", verify)',
        '  app.get("/me", me)',
        "}",
      ],
      "routes",
      "framework:fastify:plugin:registers-on-parameter",
      "medium",
    ],
  ])("is read %s", async (_label, lines, name, derivedBy, confidence) => {
    const symbol = await scanOf("src/plugin.ts", [...lines, ""].join("\n"))

    expect(symbol(name)).toMatchObject({
      extKind: "framework:fastify:plugin",
      confidence,
      derivedBy: [derivedBy],
      middleware: ['"get /me" verify'],
    })
  })
})

describe("scan — a module-level registration of another shape", () => {
  it("names each route of a chain under its method and path", async () => {
    const symbol = await scanOf(
      "src/a.ts",
      [
        'import Fastify from "fastify"',
        "const app = Fastify()",
        'app.get("/a", a).post("/b", { preHandler: guard }, b)',
        "",
      ].join("\n"),
    )

    expect(symbol("app__post__$a__d0")).toMatchObject({
      extKind: "framework:fastify:route",
      derivedBy: ["framework:fastify:route:app.post", "framework:fastify:route:app.get"],
      middleware: ['"get /a"', '"post /b" guard'],
    })
  })

  it("names a route() of one method under its method and path", async () => {
    const symbol = await scanOf(
      "src/a.ts",
      [
        'import Fastify from "fastify"',
        "const app = Fastify()",
        'app.route({ method: "GET", url: "/a", preHandler: guard, handler: a })',
        "",
      ].join("\n"),
    )

    expect(symbol("app__route__d0").middleware).toEqual(['"get /a" guard'])
  })

  it("reads a name withTypeProvider binds to the instance as the instance", async () => {
    const symbol = await scanOf(
      "src/a.ts",
      [
        'import Fastify from "fastify"',
        "const app = Fastify()",
        "const server = app.withTypeProvider<ZodTypeProvider>()",
        'app.addHook("onRequest", authenticate)',
        'server.get("/x", handler)',
        "",
      ].join("\n"),
    )

    expect(symbol("server__get__$x__d0")).toMatchObject({
      extKind: "framework:fastify:route",
      confidence: "high",
      middleware: ["authenticate"],
    })
  })

  it("reads a registration `void` leaves unawaited", async () => {
    const symbol = await scanOf(
      "src/a.ts",
      [
        'import Fastify from "fastify"',
        "const app = Fastify()",
        'void app.register(async (child) => { child.get("/a", a) }, { prefix: "/v1" })',
        "",
      ].join("\n"),
    )

    expect(symbol("app__register__d0").middleware).toEqual(['"get /v1/a"'])
  })

  it("calls an inline hook among a route's options beside an inline handler", async () => {
    const symbol = await scanOf(
      "src/a.ts",
      [
        'import Fastify from "fastify"',
        "const app = Fastify()",
        'app.get("/a", { preHandler: async (req) => { await check(req) } }, async () => list())',
        "",
      ].join("\n"),
    )

    expect(symbol("app__get__$a__d0").calls).toEqual(["check@3", "list@3"])
  })

  it("calls the plugin fastify-plugin wraps where the registration hands it", async () => {
    const symbol = await scanOf(
      "src/a.ts",
      [
        'import Fastify from "fastify"',
        'const fp = require("fastify-plugin")',
        'import { users } from "./users"',
        "const app = Fastify()",
        "app.register(fp(users))",
        "",
      ].join("\n"),
    )

    expect(symbol("app__register__fp__d0")).toMatchObject({
      extKind: "framework:fastify:register",
      derivedBy: ["framework:fastify:register:app.register", "fastify-plugin"],
      calls: ["app.register@5", "fp@5", "users@5"],
    })
  })

  it("reads a plugin written with `satisfies`", async () => {
    const symbol = await scanOf(
      "src/a.ts",
      [
        'import type { FastifyPluginCallback } from "fastify"',
        "export const users = ((fastify, opts, done) => {",
        '  fastify.get("/", list)',
        "  done()",
        "}) satisfies FastifyPluginCallback",
        "",
      ].join("\n"),
    )

    expect(symbol("users")).toMatchObject({
      extKind: "framework:fastify:plugin",
      confidence: "high",
      derivedBy: ["framework:fastify:plugin:FastifyPluginCallback"],
      middleware: ['"get /"'],
    })
  })
})

describe("scan — what is not Fastify's", () => {
  it.each([
    [
      "a route-shaped call in a file that does not import Fastify",
      'cache.get("/key", fallback)\n',
      "cache__get__$key__d0",
    ],
    [
      "a shorthand method handed no handler",
      'import Fastify from "fastify"\nconst app = Fastify()\napp.get("port")\n',
      "app__get__port__d0",
    ],
    [
      "a function registering on a parameter Fastify's documentation does not name, with no import",
      'export function routes(router) { router.get("/", list) }\n',
      "routes",
    ],
    [
      "a function written with an instance type it registers nothing on",
      'import type { FastifyInstance } from "fastify"\nexport function port(app: FastifyInstance) { return app.server.address() }\n',
      "port",
    ],
    [
      "a function whose first parameter is typed as another library's",
      'import type { FastifyInstance } from "fastify"\nexport async function evict(cache: Cache, key: string) { await cache.delete(key, opts) }\n',
      "evict",
    ],
    [
      "a function that only calls another with what it is handed",
      'import Fastify from "fastify"\nexport function show(value) { print(value) }\n',
      "show",
    ],
    [
      "a function that makes an instance and registers nothing on it",
      'import Fastify from "fastify"\nexport function port() { const app = Fastify(); return app.server.address() }\n',
      "port",
    ],
    [
      "a shorthand method handed an array, which Fastify takes as no handler",
      'import Fastify from "fastify"\nconst app = Fastify()\napp.get("/a", [first, second])\n',
      "app__get__$a__d0",
    ],
    [
      "a call on what a decorator holds",
      'import Fastify from "fastify"\nconst app = Fastify()\napp.redis.get("user:1", onUser)\n',
      "app__get__userZ1__d0",
    ],
  ])("leaves alone %s", async (_label, source, name) => {
    await workspace.writeSource("src/a.ts", source)

    expect(symbolNamed(await scanWorkspace(), name).extKind).toBeNull()
  })

  it("grades a registration on a receiver the module does not make, in a file that imports Fastify, medium", async () => {
    const symbol = await scanOf(
      "src/a.ts",
      [
        'import type { FastifyInstance } from "fastify"',
        'import { server } from "./server"',
        'server.get("/x", handler)',
        "",
      ].join("\n"),
    )

    expect(symbol("server__get__$x__d0")).toMatchObject({
      extKind: "framework:fastify:route",
      confidence: "medium",
    })
  })
})

describe("scan — the route a plugin serves", () => {
  /** The middleware of a typed plugin whose body is `lines`. */
  async function entriesOf(lines: readonly string[]): Promise<readonly string[]> {
    const symbol = await scanOf(
      "src/plugin.ts",
      [
        'import type { FastifyPluginAsync } from "fastify"',
        'import fp from "fastify-plugin"',
        "export const plugin: FastifyPluginAsync = async (fastify) => {",
        ...lines.map((line) => `  ${line}`),
        "}",
        "",
      ].join("\n"),
    )
    return symbol("plugin").middleware
  }

  it.each([
    [
      "a prefix ending in a slash, which Fastify does not double",
      ['fastify.register(async (v1) => { v1.get("/a", a) }, { prefix: "/v1/" })'],
      ['"get /v1/a"'],
    ],
    [
      "the root path under a prefix, which serves the prefix",
      ['fastify.register(async (v1) => { v1.get("/", a) }, { prefix: "/v1" })'],
      ['"get /v1"'],
    ],
    [
      "a prefix written without its slash",
      ['fastify.register(async (v1) => { v1.get("/a", a) }, { prefix: "v1" })'],
      ['"get /v1/a"'],
    ],
    [
      "prefixes nested",
      [
        "fastify.register(async (api) => {",
        '  api.register(async (v1) => { v1.get("/a", a) }, { prefix: "/v1" })',
        '}, { prefix: "/api" })',
      ],
      ['"get /api/v1/a"'],
    ],
    [
      "a prefix decided at run time",
      ['fastify.register(async (v1) => { v1.get("/a", a) }, { prefix: version })'],
      ['"get <computed>/a"'],
    ],
    [
      "a plugin run through fastify-plugin, whose prefix Fastify ignores and whose hooks are its parent's",
      [
        'fastify.get("/a", a)',
        'fastify.register(fp(async (shared) => { shared.addHook("onRequest", verify) }), { prefix: "/x" })',
      ],
      ['"get /a" verify'],
    ],
    [
      "a hook a nested plugin adds, which its parent's routes do not run",
      [
        'fastify.get("/a", a)',
        'fastify.register(async (child) => { child.addHook("onRequest", verify); child.get("/b", b) })',
      ],
      ['"get /a"', '"get /b" verify'],
    ],
    [
      "a hook added after the route, which Fastify still runs for it",
      ['fastify.get("/a", a)', 'fastify.addHook("preValidation", check)'],
      ['"get /a" check'],
    ],
    [
      "the hooks in the order Fastify runs them, whatever order they are added in",
      [
        'fastify.addHook("preHandler", load)',
        'fastify.addHook("onRequest", verify)',
        'fastify.get("/a", { preParsing: [limit, size] }, a)',
      ],
      ['"get /a" verify', '"get /a" limit', '"get /a" size', '"get /a" load'],
    ],
    [
      "a hook that runs after the handler, which is no middleware",
      ['fastify.addHook("onSend", compress)', 'fastify.get("/a", a)'],
      ['"get /a"'],
    ],
    [
      "options carrying the handler",
      ['fastify.get("/a", { preHandler: guard, handler: a })'],
      ['"get /a" guard'],
    ],
    [
      "options held in a name, which are marked as not read",
      ['fastify.get("/a", routeOptions, a)'],
      ['"get /a" ...routeOptions'],
    ],
    [
      "a route() whose method is decided at run time",
      ['fastify.route({ method: verb, url: "/a", handler: a })'],
      ['"<computed> /a"'],
    ],
    [
      "a route() written with path and a lower-case method",
      ['fastify.route({ method: "post", path: "/a", preHandler: [guard], handler: a })'],
      ['"post /a" guard'],
    ],
    [
      "routes in the order of their path, then their method",
      ['fastify.post("/b", b)', 'fastify.get("/b", b)', 'fastify.get("/a", a)'],
      ['"get /a"', '"get /b"', '"post /b"'],
    ],
    ["a chain of routes", ['fastify.get("/a", a).post("/b", b)'], ['"get /a"', '"post /b"']],
    [
      "the handler for unmatched requests, under the prefix it answers",
      [
        'fastify.register(async (v1) => { v1.setNotFoundHandler({ preHandler: limit }, missing) }, { prefix: "/v1" })',
      ],
      ['"not-found /v1" limit'],
    ],
    [
      "a child prefix without its slash under a parent prefix ending in one",
      [
        "fastify.register(async (v1) => {",
        '  v1.register(async (v2) => { v2.get("/a", a) }, { prefix: "v2" })',
        '}, { prefix: "/v1/" })',
      ],
      ['"get /v1/v2/a"'],
    ],
    [
      "a route a plugin run through fastify-plugin serves, under its parent's prefix, its hooks once",
      [
        "fastify.register(async (api) => {",
        '  api.register(fp(async (shared) => { shared.addHook("onRequest", verify); shared.get("/s", s) }), { prefix: "/x" })',
        '}, { prefix: "/api" })',
      ],
      ['"get /api/s" verify'],
    ],
    [
      "a plugin fastify-plugin is told to encapsulate, which takes its prefix and keeps its hooks",
      [
        'fastify.register(fp(async (enc) => { enc.addHook("onRequest", guard); enc.get("/a", a) }, { encapsulate: true }), { prefix: "/x" })',
        'fastify.get("/out", out)',
      ],
      ['"get /out"', '"get /x/a" guard'],
    ],
    [
      "a route registered by a returned call and by a call `void` leaves unawaited",
      ['void fastify.get("/a", a)', 'return fastify.get("/b", b)'],
      ['"get /a"', '"get /b"'],
    ],
    [
      "registrations on a name withTypeProvider binds to the instance",
      [
        "const server = fastify.withTypeProvider<ZodTypeProvider>()",
        'server.addHook("onRequest", authenticate)',
        'server.delete("/x", { preHandler: admin }, purge)',
      ],
      ['"delete /x" authenticate', '"delete /x" admin'],
    ],
    [
      "no route in a call on what a decorator holds",
      ['fastify.redis.get("user:1", onUser)', "fastify.metrics.client.register(counter)"],
      [],
    ],
    [
      "a spread among a route's options, marked where it may hand hooks",
      ['fastify.get("/a", { ...protectedRoute, schema: S }, a)'],
      ['"get /a" ...protectedRoute'],
    ],
    [
      "a spread written after a hook, which may replace it",
      ['fastify.get("/a", { preHandler: authenticate, ...publicRoute }, a)'],
      ['"get /a" authenticate', '"get /a" ...publicRoute'],
    ],
    [
      "a hook under a computed key, marked as not read",
      ['fastify.get("/a", { [HOOK]: guard }, a)'],
      ['"get /a" <computed>'],
    ],
    [
      "a route() handed no method, which serves nothing",
      ['fastify.route({ method: [], url: "/x", handler: h })'],
      [],
    ],
    [
      "a route() whose hook and handler are written as their names alone",
      ['fastify.route({ method: "DELETE", url: "/a", preHandler, handler })'],
      ['"delete /a" preHandler'],
    ],
    [
      "options whose hook and handler are written as their names alone",
      ['fastify.get("/a", { preHandler, handler })'],
      ['"get /a" preHandler'],
    ],
    [
      "options whose hook and handler are written as methods, an inline hook named nowhere",
      ['fastify.get("/a", { async preHandler(request) {}, handler(request, reply) {} })'],
      ['"get /a"'],
    ],
    [
      "two hooks of one phase, in the order they are added",
      [
        'fastify.addHook("onRequest", first)',
        'fastify.addHook("onRequest", second)',
        'fastify.get("/a", a)',
      ],
      ['"get /a" first', '"get /a" second'],
    ],
    [
      "a parent's hook ahead of its child's own in one phase",
      [
        'fastify.addHook("onRequest", parent)',
        'fastify.register(async (child) => { child.addHook("onRequest", own); child.get("/a", a) })',
      ],
      ['"get /a" parent', '"get /a" own'],
    ],
    [
      "a context's hook ahead of the route's own in one phase",
      ['fastify.addHook("preHandler", load)', 'fastify.get("/a", { preHandler: guard }, a)'],
      ['"get /a" load', '"get /a" guard'],
    ],
    [
      "a parent's hook added after its child's register, which runs after the child's own",
      [
        'fastify.register(async (child) => { child.addHook("onRequest", own); child.get("/a", a) })',
        'fastify.addHook("onRequest", parent)',
      ],
      ['"get /a" own', '"get /a" parent'],
    ],
    [
      "a parent's hook added after an awaited register of its child, which runs after the child's own",
      [
        'await fastify.register(async (child) => { child.addHook("onRequest", own); child.get("/a", a) })',
        'fastify.addHook("onRequest", parent)',
      ],
      ['"get /a" own', '"get /a" parent'],
    ],
    [
      "a hook a plugin run through fastify-plugin adds after a child's register, which reaches the child",
      [
        'fastify.register(async (child) => { child.addHook("onRequest", own); child.get("/a", a) })',
        'fastify.register(fp(async (shared) => { shared.addHook("onRequest", verify) }))',
      ],
      ['"get /a" own', '"get /a" verify'],
    ],
  ])("reads %s", async (_label, lines, entries) => {
    expect(await entriesOf(lines)).toEqual(entries)
  })

  it.each(["get", "head", "post", "put", "delete", "options", "patch", "all"])(
    "reads a route the %s shorthand registers",
    async (method) => {
      expect(await entriesOf([`fastify.${method}("/a", a)`])).toEqual([`"${method} /a"`])
    },
  )

  it.each([
    ["a member", "users.list"],
    ["a key", 'handlers["list"]'],
    ["a factory's call", "makeHandler(db)"],
    ["a function expression", "function (request, reply) {}"],
    ["a choice between two", "flag ? purge : list"],
  ])("reads a route whose handler is %s", async (_label, handler) => {
    expect(await entriesOf([`fastify.delete("/x", { preHandler: guard }, ${handler})`])).toEqual([
      '"delete /x" guard',
    ])
  })
})

describe("scan — a plugin the module declares and registers by name", () => {
  const SERVER = (...lines: string[]) =>
    [
      'import Fastify from "fastify"',
      'import fp from "fastify-plugin"',
      'import { a, authenticate, verify, x } from "./handlers"',
      "const app = Fastify()",
      ...lines,
      "",
    ].join("\n")

  it("reads its routes under the prefix it is registered with, with the hooks its parent gives them", async () => {
    const symbol = await scanOf(
      "src/server.ts",
      SERVER(
        'async function routes(fastify) { fastify.get("/a", a) }',
        'app.addHook("onRequest", authenticate)',
        'app.register(routes, { prefix: "/v1" })',
      ),
    )

    expect(symbol("routes").middleware).toEqual(['"get /v1/a" authenticate'])
    expect(symbol("app__register__routes__d0")).toMatchObject({
      extKind: "framework:fastify:register",
      middleware: ['"register /v1" routes'],
      calls: ["app.register@7", "routes@7"],
    })
  })

  it("reads its routes under each place it is registered", async () => {
    const symbol = await scanOf(
      "src/server.ts",
      SERVER(
        'async function routes(fastify) { fastify.get("/a", a) }',
        'app.register(routes, { prefix: "/v1" })',
        'app.register(routes, { prefix: "/v2" })',
      ),
    )

    expect(symbol("routes").middleware).toEqual(['"get /v1/a"', '"get /v2/a"'])
  })

  it("reads a plugin only another plugin of the module registers under that plugin's prefix alone", async () => {
    const symbol = await scanOf(
      "src/routes.ts",
      [
        'import type { FastifyInstance } from "fastify"',
        'async function admin(fastify: FastifyInstance) { fastify.get("/x", x) }',
        'export async function api(fastify: FastifyInstance) { fastify.register(admin, { prefix: "/admin" }) }',
        "",
      ].join("\n"),
    )

    expect(symbol("admin").middleware).toEqual(['"get /admin/x"'])
  })

  it("reads a plugin that registers itself once, as written", async () => {
    const symbol = await scanOf(
      "src/server.ts",
      SERVER(
        "async function loop(fastify) {",
        '  fastify.get("/a", a)',
        '  fastify.register(loop, { prefix: "/x" })',
        "}",
      ),
    )

    expect(symbol("loop").middleware).toEqual(['"register /x" loop', '"get /a"'])
  })

  it("reads a plugin another plugin of the module registers under both prefixes", async () => {
    const symbol = await scanOf(
      "src/server.ts",
      SERVER(
        'async function admin(fastify) { fastify.get("/x", x) }',
        'async function api(fastify) { fastify.register(admin, { prefix: "/admin" }) }',
        'app.register(api, { prefix: "/api" })',
      ),
    )

    expect(symbol("admin").middleware).toEqual(['"get /api/admin/x"'])
  })

  it.each([
    [
      "a const holding fastify-plugin's wrapper",
      ['const auth = fp(async (f) => { f.addHook("onRequest", verify) })', "app.register(auth)"],
      ["verify"],
    ],
    [
      "a function the registration wraps in fastify-plugin",
      ['async function auth(f) { f.addHook("onRequest", verify) }', "app.register(fp(auth))"],
      ["verify"],
    ],
    [
      "a function fastify-plugin wraps elsewhere in the module",
      [
        'async function auth(f) { f.addHook("onRequest", verify) }',
        "export default fp(auth)",
        "app.register(auth)",
      ],
      ["verify"],
    ],
    [
      "a function registered without fastify-plugin, whose hooks stay its own",
      ['async function auth(f) { f.addHook("onRequest", verify) }', "app.register(auth)"],
      [],
    ],
  ])("gives the hooks %s adds to its parent's routes", async (_label, lines, middleware) => {
    const symbol = await scanOf("src/server.ts", SERVER(...lines, 'app.get("/a", a)'))

    expect(symbol("app__get__$a__d0").middleware).toEqual(middleware)
  })

  it("classifies a function the module exports through fastify-plugin by that word", async () => {
    const symbol = await scanOf(
      "src/plugin.ts",
      [
        'import fp from "fastify-plugin"',
        "async function routes(fastify) {",
        '  fastify.get("/me", me)',
        "}",
        "export default fp(routes)",
        "",
      ].join("\n"),
    )

    expect(symbol("routes")).toMatchObject({
      extKind: "framework:fastify:plugin",
      confidence: "high",
      derivedBy: ["framework:fastify:plugin:fastify-plugin"],
      middleware: ['"get /me"'],
    })
  })
})

describe("scan — a plugin registered by reference", () => {
  it.each([
    ["app.register(users)", '"register" users'],
    ['app.register(users, { prefix: "/users" })', '"register /users" users'],
    ["app.register(users, { prefix: config.prefix })", '"register <computed>" users'],
    ["app.register(users, options)", '"register <computed>" users, options'],
    ["app.register(users, { logLevel: 'warn' })", '"register" users, { logLevel: "warn" }'],
    [
      "app.register(limit, { prefix: '/v1', max: 5, onExceeding() {}, 'ban': 2 })",
      '"register /v1" limit, { ban: 2, max: 5, onExceeding: … }',
    ],
    [
      "app.register(limit, { ...shared, max: 5 })",
      '"register <computed>" limit, { ...shared, max: 5 }',
    ],
    ['app.register(fp(users), { prefix: "/ignored" })', '"register" users'],
    ['app.register(require("./users"), { prefix: "/v1" })', '"register /v1" require("./users")'],
    ['app.register(import("./users"), { prefix: "/v1" })', '"register /v1" import("./users")'],
    [
      'app.register((await import("./users")).default, { prefix: "/v1" })',
      '"register /v1" import("./users").default',
    ],
    ['app.register(await import("./users"))', '"register" import("./users")'],
    [
      'app.register(async (child) => { child.register(users, { prefix: "/b" }) }, { prefix: "/a" })',
      '"register /a/b" users',
    ],
  ])("`%s` names it after the prefix it is under", async (registration, entry) => {
    await workspace.writeSource(
      "src/server.ts",
      [
        'import Fastify from "fastify"',
        'import fp from "fastify-plugin"',
        'import users from "./users"',
        "const app = Fastify()",
        registration,
        "",
      ].join("\n"),
    )
    const { ir } = await scanWorkspace()

    expect(ir.symbols.flatMap(({ middleware }) => middleware ?? [])).toEqual([entry])
  })

  it("names what a plugin registers ahead of the routes it serves, in the order they load", async () => {
    const symbol = await scanOf(
      "src/api.ts",
      [
        'import type { FastifyInstance } from "fastify"',
        'import { audit, list, users } from "./parts"',
        "export async function api(fastify: FastifyInstance) {",
        '  fastify.get("/", list)',
        '  fastify.register(users, { prefix: "/users" })',
        "  fastify.register(audit)",
        "}",
        "",
      ].join("\n"),
    )

    expect(symbol("api").middleware).toEqual([
      '"register /users" users',
      '"register" audit',
      '"get /"',
    ])
  })
})

describe("scan — a function handed an instance", () => {
  it("is no plugin where it only hands it on, and what it hands it to is served through it", async () => {
    await workspace.writeSource(
      "src/server.ts",
      [
        'import Fastify, { type FastifyInstance } from "fastify"',
        "const app = Fastify()",
        "registerAll(app)",
        "function registerAll(server: FastifyInstance) { registerUsers(server) }",
        'function registerUsers(server: FastifyInstance) { server.get("/users", list) }',
        "",
      ].join("\n"),
    )
    const result = await scanWorkspace()

    expect(readOf(symbolNamed(result, "registerAll"))).toMatchObject({
      extKind: null,
      derivedBy: ["framework:fastify:handed:FastifyInstance"],
      middleware: [],
    })
    expect(symbolNamed(result, "registerUsers").routes).toEqual([httpRoute("GET", "/users")])
  })

  it("is read once in an instance, however many functions hand it on and in whatever circle", async () => {
    await workspace.writeSource(
      "src/server.ts",
      [
        'import Fastify, { type FastifyInstance } from "fastify"',
        "const app = Fastify()",
        "registerAll(app)",
        "function registerAll(server: FastifyInstance) { registerUsers(server); registerOrders(server) }",
        'function registerUsers(server: FastifyInstance) { server.get("/users", list); registerOrders(server) }',
        'function registerOrders(server: FastifyInstance) { server.get("/orders", list); registerUsers(server) }',
        "",
      ].join("\n"),
    )
    const result = await scanWorkspace()

    expect(readOf(symbolNamed(result, "registerUsers")).middleware).toEqual(['"get /users"'])
    expect(readOf(symbolNamed(result, "registerOrders")).middleware).toEqual(['"get /orders"'])
  })

  it.each([
    [
      "a function within another that calls itself",
      [
        "export async function waitForJob(jobId) {",
        "  const poll = async (id) => {",
        "    const job = await getJob(id)",
        "    if (job.done) return job",
        "    return poll(id)",
        "  }",
        "  poll(jobId)",
        "}",
      ],
      "waitForJob",
    ],
    [
      "functions within another that call each other",
      [
        "export function parse(input) {",
        "  function list(state) { item(state) }",
        "  function item(state) { list(state) }",
        "  list(input)",
        "}",
      ],
      "parse",
    ],
    [
      "a plugin within another that registers itself",
      [
        "export async function api(fastify) {",
        "  async function tree(child) { child.register(tree, { prefix: '/t' }) }",
        "  fastify.register(tree)",
        "}",
      ],
      "api",
    ],
  ])("leaves the file of %s read", async (_, lines, name) => {
    await workspace.writeSource("src/a.ts", `${lines.join("\n")}\n`)
    const { symbols } = await scanWithoutWarnings(workspace.root, lineup)

    expect(symbols.map((symbol) => symbol.name)).toContain(name)
  })
})

describe("scan — the instance a module makes", () => {
  it.each([
    ['import Fastify from "fastify"\nexport const app = Fastify()', "Fastify"],
    ['import { fastify } from "fastify"\nexport const app = fastify({ logger: true })', "fastify"],
    ['import * as F from "fastify"\nexport const app = F.fastify()', "F.fastify"],
    ['const Fastify = require("fastify")\nexport const app = Fastify()', "Fastify"],
    ['export const app = require("fastify")({ logger: true })', "require"],
    [
      'import Fastify from "fastify"\nexport const app = Fastify().withTypeProvider<TypeBoxTypeProvider>()',
      "Fastify",
    ],
  ])("is read off `%s`", async (source, factory) => {
    const symbol = await scanOf("src/a.ts", `${source}\n`)

    expect(symbol("app")).toMatchObject({
      extKind: "framework:fastify:instance",
      derivedBy: [`framework:fastify:instance:${factory}`],
    })
  })

  it("is read off a name `withTypeProvider` gives it, whichever module makes it", async () => {
    const symbol = await scanOf(
      "src/a.ts",
      [
        'import Fastify from "fastify"',
        'import { shared } from "./shared"',
        "const app = Fastify()",
        "export const typed = app.withTypeProvider<TypeBoxTypeProvider>()",
        "export const other = shared.withTypeProvider<TypeBoxTypeProvider>()",
        "",
      ].join("\n"),
    )

    expect(symbol("typed")).toMatchObject({
      extKind: "framework:fastify:instance",
      confidence: "high",
      derivedBy: ["framework:fastify:instance:app.withTypeProvider"],
    })
    expect(symbol("other")).toMatchObject({
      extKind: "framework:fastify:instance",
      confidence: "medium",
    })
  })

  it.each([
    ['import Fastify from "fastify"\nexport const port = Fastify().listen()'],
    ['import type Fastify from "fastify"\nexport const app = Fastify()'],
    ['import Fastify from "fastify-mock"\nexport const app = Fastify()'],
  ])("is not read off `%s`", async (source) => {
    await workspace.writeSource("src/a.ts", `${source}\n`)

    const { ir } = await scanWorkspace()
    expect(ir.symbols.filter((symbol) => symbol.extKind === "framework:fastify:instance")).toEqual(
      [],
    )
  })
})

describe("scan — a registration written with type arguments behind an `await` or a `void`", () => {
  const server = (statement: string) =>
    [
      'import Fastify from "fastify"',
      'import { a, guard } from "./handlers"',
      "const app = Fastify()",
      statement,
      "",
    ].join("\n")

  it.each([
    [
      "an awaited plugin",
      'await app.register<Opts>(async (child) => { child.get("/a", a) }, { prefix: "/v1" })',
      "app__register__d0",
    ],
    [
      "a `void` plugin",
      'void app.register<Opts>(async (child) => { child.get("/a", a) }, { prefix: "/v1" })',
      "app__register__d0",
    ],
    [
      "an awaited route with a hook",
      'await app.get<Ctx>("/a", { preHandler: guard }, a)',
      "app__get__$a__d0",
    ],
    ["an awaited hook", 'await app.addHook<H>("onRequest", guard)', "app__addHook__onRequest__d0"],
  ])("reads %s as it reads it without them", async (_label, statement, name) => {
    const typed = (await scanOf("src/server.ts", server(statement)))(name)
    const untyped = (await scanOf("src/server.ts", server(statement.replaceAll(/<\w+>/g, ""))))(
      name,
    )
    expect(typed).toEqual(untyped)
    expect(typed.extKind).not.toBeNull()
  })
})
