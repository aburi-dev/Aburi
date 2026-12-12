import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { frameworkEntries, symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { fastifyFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("fastify-scan")

const scanWorkspace = () =>
  scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    frameworks: [fastifyFrameworkPlugin],
  })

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
    'app.get("/users/:id", { preHandler: [requireAdmin], schema: { response: R, params: P } }, getUser)',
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
      middleware: ["get /health authenticate", "head /health authenticate"],
    })
  })

  it("reads a plugin written in place as the routes it serves under its prefix, with the hooks it inherits", async () => {
    const symbol = await scanOf("src/server.ts", SERVER)

    expect(symbol("app__register__users__d0")).toEqual({
      extKind: "framework:fastify:register",
      confidence: "high",
      derivedBy: ["framework:fastify:register:app.register", "prefix:/users"],
      middleware: [],
      calls: ["app.register@12", "users@12"],
    })
    expect(symbol("app__register__d0")).toEqual({
      extKind: "framework:fastify:plugin",
      confidence: "high",
      derivedBy: ["framework:fastify:plugin:app.register", "prefix:/v1"],
      middleware: ["post /v1/orders authenticate", "post /v1/orders requireAdmin"],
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
        "get / fastify.authenticate",
        "get /:id limit",
        "get /:id fastify.authenticate",
        "delete /admin/:id requireAdmin",
        "delete /admin/:id fastify.authenticate",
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
  ])("is read %s", async (_label, lines, name, derivedBy, confidence) => {
    const symbol = await scanOf("src/plugin.ts", [...lines, ""].join("\n"))

    expect(symbol(name)).toMatchObject({
      extKind: "framework:fastify:plugin",
      confidence,
      derivedBy: [derivedBy],
      middleware: ["get /me verify"],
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
      middleware: ["get /a", "post /b guard"],
    })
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
      middleware: ["get /"],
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
      ["get /v1/a"],
    ],
    [
      "the root path under a prefix, which serves the prefix",
      ['fastify.register(async (v1) => { v1.get("/", a) }, { prefix: "/v1" })'],
      ["get /v1"],
    ],
    [
      "a prefix written without its slash",
      ['fastify.register(async (v1) => { v1.get("/a", a) }, { prefix: "v1" })'],
      ["get /v1/a"],
    ],
    [
      "prefixes nested",
      [
        "fastify.register(async (api) => {",
        '  api.register(async (v1) => { v1.get("/a", a) }, { prefix: "/v1" })',
        '}, { prefix: "/api" })',
      ],
      ["get /api/v1/a"],
    ],
    [
      "a prefix decided at run time",
      ['fastify.register(async (v1) => { v1.get("/a", a) }, { prefix: version })'],
      ["get <computed>/a"],
    ],
    [
      "a plugin run through fastify-plugin, whose prefix Fastify ignores and whose hooks are its parent's",
      [
        'fastify.get("/a", a)',
        'fastify.register(fp(async (shared) => { shared.addHook("onRequest", verify) }), { prefix: "/x" })',
      ],
      ["get /a verify"],
    ],
    [
      "a hook a nested plugin adds, which its parent's routes do not run",
      [
        'fastify.get("/a", a)',
        'fastify.register(async (child) => { child.addHook("onRequest", verify); child.get("/b", b) })',
      ],
      ["get /a", "get /b verify"],
    ],
    [
      "a hook added after the route, which Fastify still runs for it",
      ['fastify.get("/a", a)', 'fastify.addHook("preValidation", check)'],
      ["get /a check"],
    ],
    [
      "the hooks in the order Fastify runs them, whatever order they are added in",
      [
        'fastify.addHook("preHandler", load)',
        'fastify.addHook("onRequest", verify)',
        'fastify.get("/a", { preParsing: [limit, size] }, a)',
      ],
      ["get /a verify", "get /a limit", "get /a size", "get /a load"],
    ],
    [
      "a hook that runs after the handler, which is no middleware",
      ['fastify.addHook("onSend", compress)', 'fastify.get("/a", a)'],
      ["get /a"],
    ],
    [
      "options carrying the handler",
      ['fastify.get("/a", { preHandler: guard, handler: a })'],
      ["get /a guard"],
    ],
    [
      "options held in a name, which are not read",
      ['fastify.get("/a", routeOptions, a)'],
      ["get /a"],
    ],
    [
      "a route() whose method is decided at run time",
      ['fastify.route({ method: verb, url: "/a", handler: a })'],
      ["<computed> /a"],
    ],
    [
      "a route() written with path and a lower-case method",
      ['fastify.route({ method: "post", path: "/a", preHandler: [guard], handler: a })'],
      ["post /a guard"],
    ],
    [
      "routes in the order of their path, then their method",
      ['fastify.post("/b", b)', 'fastify.get("/b", b)', 'fastify.get("/a", a)'],
      ["get /a", "get /b", "post /b"],
    ],
    ["a chain of routes", ['fastify.get("/a", a).post("/b", b)'], ["get /a", "post /b"]],
    [
      "the handler for unmatched requests, under the prefix it answers",
      [
        'fastify.register(async (v1) => { v1.setNotFoundHandler({ preHandler: limit }, missing) }, { prefix: "/v1" })',
      ],
      ["not-found /v1 limit"],
    ],
  ])("reads %s", async (_label, lines, entries) => {
    expect(await entriesOf(lines)).toEqual(entries)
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
