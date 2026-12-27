import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWithoutWarnings } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { fastifyFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("fastify-endpoints")

const lineup = { languages: [langTypescriptPlugin], frameworks: [fastifyFrameworkPlugin] }

/** What each Symbol that serves a route serves, by its name, or `unplaced` where no path was found. */
async function served(
  files: Readonly<Record<string, readonly string[]>>,
): Promise<Record<string, readonly string[]>> {
  for (const [path, lines] of Object.entries(files)) {
    await workspace.writeSource(path, `${lines.join("\n")}\n`)
  }
  const { symbols } = await scanWithoutWarnings(workspace.root, lineup)
  return Object.fromEntries(
    symbols.flatMap(({ name, routes, unplacedRoutes }) => {
      const written = (routes ?? []).map(({ method, path }) => `${method} ${path}`)
      if (unplacedRoutes === true) written.push("unplaced")
      return written.length === 0 ? [] : [[name, written]]
    }),
  )
}

const app = (...lines: string[]) => [
  'import Fastify from "fastify"',
  "export const app = Fastify()",
  ...lines,
]

/** A module whose default export is a plugin serving `GET /list`. */
const USERS = [
  'import type { FastifyInstance } from "fastify"',
  "export default async function users(fastify: FastifyInstance) {",
  '  fastify.get("/list", async () => [])',
  "}",
]

describe("scan — where an instance serves a route", () => {
  it.each([
    ['app.get("/users", list)', ["GET /users"]],
    ['app.get("/", list)', ["GET /"]],
    ['app.all("/health", list)', ["* /health"]],
    [
      'app.route({ method: ["GET", "PURGE"], url: "/cache", handler: list })',
      ["GET /cache", "PURGE /cache"],
    ],
    ['app.get("/items/:id?", list)', ["GET /items", "GET /items/{id}"]],
    ['app.get("/files/*", list)', ["GET /files/{...}"]],
    ['app.get("*", list)', ["GET /{...}"]],
    ["app.get(USERS, list)", ["GET /v1/users"]],
    ["app.route({ method, url, handler: list })", ["PATCH /v1/item"]],
    ['app.get(BASE + "/a", list)', ["GET /v1/a"]],
    [`app.get(\`\${config.base}/b\`, list)`, ["GET */b"]],
  ])("serves `%s` at each path it spells", async (registration, routes) => {
    const symbols = await served({
      "src/app.ts": app(
        'const BASE = "/v1"',
        `const USERS = \`\${BASE}/users\``,
        'const method = "PATCH"',
        'const url = "/v1/item"',
        registration,
        "function list() {}",
      ),
    })

    expect(Object.values(symbols)).toEqual([routes])
  })

  it.each([
    ["a path the file does not spell", "app.get(config.path, list)"],
    ["a path a `let` holds", 'let path = "/a"\napp.get(path, list)'],
    ["a path that ends in a computed part", `app.get(\`/a/\${config.path}\`, list)`],
    ["a parameter its pattern narrows", String.raw`app.get("/post/:id(\\d+)", list)`],
    ["two parameters in one segment", 'app.get("/at/:lat-:lng", list)'],
    ["an escaped colon", 'app.get("/name::verb", list)'],
    ["a wildcard within a segment", 'app.get("/static*", list)'],
    ["a brace", 'app.get("/a{b}", list)'],
    [
      "a method the file does not spell",
      'app.route({ method: config.method, url: "/a", handler: list })',
    ],
    ["the handler of unmatched requests", "app.setNotFoundHandler(list)"],
  ])("declares no route at %s", async (_label, registration) => {
    expect(await served({ "src/app.ts": app(registration, "function list() {}") })).toEqual({})
  })

  it("serves a route another module registers on the instance, or on a name withTypeProvider gives it", async () => {
    const symbols = await served({
      "src/app.ts": app("export const typed = app.withTypeProvider<ZodProvider>()"),
      "src/routes.ts": [
        'import { app, typed } from "./app"',
        'import "fastify"',
        'app.get("/plain", async () => 1)',
        'typed.get("/typed", async () => 1)',
      ],
    })

    expect(symbols).toEqual({
      app__get__$plain__d0: ["GET /plain"],
      typed__get__$typed__d0: ["GET /typed"],
    })
  })

  it("knows a route on a name no module makes an instance of, and not where it is served", async () => {
    const symbols = await served({
      "src/routes.ts": [
        'import "fastify"',
        'import { app } from "@acme/server"',
        'app.get("/a", async () => 1)',
      ],
    })

    expect(symbols).toEqual({ app__get__$a__d0: ["unplaced"] })
  })
})

describe("scan — where a plugin serves its routes", () => {
  it.each([
    [
      'import users from "./users"',
      'app.register(users, { prefix: "/v1/users" })',
      "/v1/users/list",
    ],
    ['import users from "./users"', "app.register(users)", "/list"],
    ['import users from "./users"', 'app.register(users, { prefix: "v1/" })', "/v1/list"],
    [
      'import users from "./users"',
      'app.register(users, { prefix: "/t/:tenant" })',
      "/t/{tenant}/list",
    ],
    ['import users from "./users"', "app.register(users, { prefix: API })", "/api/list"],
    [
      'import users from "./users"',
      `app.register(users, { prefix: \`\${config.base}/v2\` })`,
      "*/v2/list",
    ],
    ['import users from "./users"', "app.register(users, { prefix: config.prefix })", "*/list"],
    ['import users from "./users"', "app.register(users, options)", "*/list"],
    [
      'import users from "./users"\nconst prefix = "/s"',
      "app.register(users, { prefix })",
      "/s/list",
    ],
    ['import users from "./users"', "users(app)", "/list"],
    ['import users from "./users"', "await users(app, { audit: true })", "/list"],
    [
      'import * as routes from "./users"',
      'app.register(routes.default, { prefix: "/m" })',
      "/m/list",
    ],
    ["", 'app.register(import("./users"), { prefix: "/i" })', "/i/list"],
    ["", 'app.register(import("./users", attributes), { prefix: "/i" })', "/i/list"],
    ["", 'app.register((await import("./users")).default, { prefix: "/a" })', "/a/list"],
    ["", 'app.register(require("./users"), { prefix: "/r" })', "/r/list"],
    ["", 'app.register(require("./users").default, { prefix: "/d" })', "/d/list"],
  ])("%s\n%s", async (imported, registration, path) => {
    const symbols = await served({
      "src/users.ts": USERS,
      "src/app.ts": [imported, ...app('const API = "/api"', registration)],
    })

    expect(symbols).toEqual({ users: [`GET ${path}`] })
  })

  it("serves a plugin the scan sees no registration of under a prefix no file says", async () => {
    expect(await served({ "src/users.ts": USERS })).toEqual({ users: ["GET */list"] })
  })

  it("serves a plugin under each prefix it is registered with, through the plugins that register it", async () => {
    const symbols = await served({
      "src/users.ts": USERS,
      "src/api.ts": [
        'import type { FastifyPluginAsync } from "fastify"',
        'import users from "./users"',
        "export const api: FastifyPluginAsync = async (fastify) => {",
        '  fastify.get("/", async () => 1)',
        '  fastify.register(users, { prefix: "/users" })',
        "  fastify.register(async (child) => {",
        '    child.get("/ping", async () => 1)',
        '    child.register(users, { prefix: "/team" })',
        '  }, { prefix: "/admin" })',
        "}",
      ],
      "src/app.ts": [
        'import { api } from "./api"',
        ...app('app.register(api, { prefix: "/v1" })', 'app.register(api, { prefix: "/v2" })'),
      ],
    })

    expect(symbols).toEqual({
      api: ["GET /v1", "GET /v1/admin/ping", "GET /v2", "GET /v2/admin/ping"],
      users: [
        "GET /v1/admin/team/list",
        "GET /v1/users/list",
        "GET /v2/admin/team/list",
        "GET /v2/users/list",
      ],
    })
  })

  it("serves what a registration written in place registers as that registration's own", async () => {
    const symbols = await served({
      "src/users.ts": USERS,
      "src/app.ts": [
        'import users from "./users"',
        ...app(
          "app.register(async (child) => {",
          '  child.post("/orders", async () => 1)',
          '  child.register(users, { prefix: "/users" })',
          '}, { prefix: "/v1" })',
        ),
      ],
    })

    expect(symbols).toEqual({
      app__register__d0: ["POST /v1/orders"],
      users: ["GET /v1/users/list"],
    })
  })

  it.each([
    ["export default fp(routes)", "async function routes(fastify) { ROUTE }"],
    [
      "const plugin = fp(routes)\nexport default plugin",
      "const routes = async (fastify) => { ROUTE }",
    ],
    ["export default fp(async (fastify) => { ROUTE })", ""],
    ["const plugin = fp(async (fastify) => { ROUTE })\nexport default plugin", ""],
  ])(
    "serves a plugin fastify-plugin wraps where the wrapper is registered: %s",
    async (...written) => {
      const symbols = await served({
        "src/plugin.ts": [
          'import fp from "fastify-plugin"',
          ...written.map((line) => line.replace("ROUTE", 'fastify.get("/a", async () => 1)')),
        ],
        "src/app.ts": ['import plugin from "./plugin"', ...app("app.register(plugin)")],
      })

      expect(Object.values(symbols)).toEqual([["GET /a"]])
    },
  )

  it.each([
    "module.exports = async function (fastify) { ROUTE }",
    "module.exports = async function users(fastify) { ROUTE }",
    "module.exports = async (fastify) => { ROUTE }",
    "async function users(fastify) { ROUTE }\nmodule.exports = users",
    "exports = module.exports = async function (fastify) { ROUTE }",
    "exports.default = async (fastify) => { ROUTE }",
  ])("serves a CommonJS plugin where `require` registers it: %s", async (written) => {
    const symbols = await served({
      "src/plugin.js": [written.replace("ROUTE", 'fastify.get("/a", async () => 1)')],
      "src/app.js": [
        'const app = require("fastify")()',
        'app.register(require("./plugin"), { prefix: "/v1" })',
      ],
    })

    expect(Object.values(symbols)).toEqual([["GET /v1/a"]])
  })

  it("reads a name a function around the registration binds as that function's own", async () => {
    const symbols = await served({
      "src/api.ts": [
        'import type { FastifyInstance } from "fastify"',
        "async function users(fastify: FastifyInstance) {",
        '  fastify.get("/shadowed", async () => 1)',
        "}",
        'const PREFIX = "/module"',
        "export async function api(fastify: FastifyInstance, load: () => unknown) {",
        '  const PREFIX = "/own"',
        "  const users = load()",
        '  fastify.register(users, { prefix: "/unread" })',
        "  async function nested(child: FastifyInstance) {",
        '    child.get("/nested", async () => 1)',
        "  }",
        "  fastify.register(nested, { prefix: PREFIX })",
        "}",
      ],
      "src/app.ts": ['import { api } from "./api"', ...app("app.register(api)")],
    })

    expect(symbols).toEqual({ api: ["GET /own/nested"], users: ["GET */shadowed"] })
  })
})

describe("scan — a function that makes its own instance", () => {
  const BUILD = [
    'import Fastify from "fastify"',
    'import users from "./users"',
    'import { list } from "./handlers"',
    "export function build(options = {}) {",
    "  const app = Fastify(options)",
    "  app.addHook('onRequest', authenticate)",
    '  app.register(users, { prefix: "/users" })',
    '  app.get("/health", list)',
    "  registerAdmin(app)",
    "  return app",
    "}",
    "function registerAdmin(app) {",
    '  app.delete("/admin/:id", list)',
    "}",
  ]

  it("serves what it registers, and what it hands the instance to registers, at the root", async () => {
    const symbols = await served({ "src/users.ts": USERS, "src/build.ts": BUILD })

    expect(symbols).toEqual({
      build: ["GET /health"],
      registerAdmin: ["DELETE /admin/{id}"],
      users: ["GET /users/list"],
    })
  })

  it("names what it registers and what runs ahead of its routes", async () => {
    await workspace.writeSource("src/build.ts", BUILD.join("\n"))
    const { symbols } = await scanWithoutWarnings(workspace.root, lineup)
    const read = (name: string) => symbols.find((symbol) => symbol.name === name)

    expect(read("build")).toMatchObject({
      extKind: "framework:fastify:factory",
      middleware: ['"register /users" users', '"get /health" authenticate'],
    })
    expect(read("registerAdmin")).toMatchObject({
      extKind: "framework:fastify:plugin",
      middleware: ['"delete /admin/:id" authenticate'],
    })
  })
})
