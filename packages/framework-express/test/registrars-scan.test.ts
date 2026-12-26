import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith, scanWithoutWarnings } from "@aburi/test-harness"
import {
  classifiedIn,
  GENERATED_DEPTH,
  GENERATED_SOURCE_CONFIG,
  GENERATED_SOURCE_TEST,
  generatedRun,
  onlyChange,
  httpRoute as route,
  symbolById,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { Config, IR, Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { expressFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("express-registrars")
const lineup = { languages: [langTypescriptPlugin], frameworks: [expressFrameworkPlugin] }

const HANDLERS = [
  `export function requireAdmin(req, res, next) { next() }`,
  `export function audit(req, res, next) { next() }`,
  `export function listUsers(req, res) { res.json([]) }`,
  `export function dropUser(req, res) { res.sendStatus(204) }`,
]
const IMPORTS = `import { audit, dropUser, listUsers, requireAdmin } from "./handlers"`

async function scanned(files: Record<string, readonly string[]>, config: Config = {}): Promise<IR> {
  await workspace.writeSource("src/handlers.ts", HANDLERS.join("\n"))
  for (const [path, lines] of Object.entries(files)) {
    await workspace.writeSource(path, lines.join("\n"))
  }
  return scanWithoutWarnings(workspace.root, lineup, config)
}

const routesModule = (...lines: string[]) => scanned({ "src/routes.ts": lines })

const EXPRESS = `import express, { type Application, type Express, Router } from "express"`

async function registerRoutes(...body: string[]): Promise<IRSymbol> {
  const ir = await routesModule(
    EXPRESS,
    IMPORTS,
    `export function registerRoutes(app: Express, limit: any) {`,
    ...body,
    `}`,
  )
  return symbolById({ ir }, "ts:src/routes.ts#registerRoutes")
}

const REGISTERS = `{ app.get("/users", listUsers) }`

describe("a function that registers on an app", () => {
  it.each([
    ["Express", EXPRESS, `function f(app: Express) ${REGISTERS}`, "high", "Express"],
    ["Application", EXPRESS, `function f(app: Application) ${REGISTERS}`, "high", "Application"],
    [
      "Router, through the default import",
      EXPRESS,
      `const f = (app: express.Router) => ${REGISTERS}`,
      "high",
      "Router",
    ],
    [
      "a type imported under another name",
      `import type { Application as App } from "express"`,
      `function f(app: App) ${REGISTERS}`,
      "high",
      "Application",
    ],
    [
      "a union with one of Express's types",
      EXPRESS,
      `function f(app: Express | null) { app!.get("/users", listUsers) }`,
      "high",
      "Express",
    ],
    [
      "one of Express's types, past the first parameter",
      EXPRESS,
      `function f(db: Database, app: Express) ${REGISTERS}`,
      "high",
      "Express",
    ],
    [
      "a type a module of the workspace names so",
      `import type { Router } from "./types"`,
      `function f(app: Router) ${REGISTERS}`,
      "medium",
      "Router",
    ],
  ])("is a registrar where its parameter is typed %s", async (_, imports, code, confidence, by) => {
    const ir = await routesModule(imports, IMPORTS, `export ${code}`)

    expect(classifiedIn(ir, "src/routes.ts", "framework:express:")).toEqual([
      `f framework:express:registrar ${confidence} framework:express:registrar:${by}`,
    ])
  })

  it.each([
    ["named app", [], `(app) => { app.get("/users", listUsers) }`],
    ["named router", [], `(router) => router.get("/users", listUsers)`],
    ["typed any", [], `(app: any) => { app.get("/users", listUsers) }`],
    ["in a file importing Express", [EXPRESS], `(server) => { server.use(requireAdmin) }`],
    [
      "in a file importing Express, a factory's handler",
      [EXPRESS],
      `(server) => { server.get("/users", audit(listUsers)) }`,
    ],
    ["named app, the handler a spread", [], `(app) => { app.get("/users", ...listUsers) }`],
  ])("is one, less surely, where an untyped first parameter %s is", async (_, imports, fn) => {
    const ir = await routesModule(...imports, IMPORTS, `export default ${fn}`)

    expect(classifiedIn(ir, "src/routes.ts", "framework:express:")).toEqual([
      "<default> framework:express:registrar medium framework:express:registrar:registers-on-parameter",
    ])
  })

  it.each([
    [
      "module.exports",
      `module.exports = (app) => ${REGISTERS}`,
      "<default>",
      "medium",
      "registers-on-parameter",
    ],
    [
      "a member of exports",
      `exports.register = function (app) ${REGISTERS}`,
      "exports.register",
      "medium",
      "registers-on-parameter",
    ],
    [
      "a const and exports at once",
      `const createApp = exports.createApp = () => { const app = express(); app.get("/users", listUsers); return app }`,
      "createApp",
      "high",
      "registers-on-own",
    ],
  ])("is one where CommonJS assigns it to %s", async (_, code, name, confidence, by) => {
    const ir = await scanned({
      "src/routes.js": [
        `const express = require("express")`,
        `const { listUsers } = require("./handlers")`,
        code,
      ],
    })

    expect(classifiedIn(ir, "src/routes.js", "framework:express:")).toEqual([
      `${name} framework:express:registrar ${confidence} framework:express:registrar:${by}`,
    ])
  })

  it.each([
    [
      "an app",
      `function createApp() { const app = express(); app.use(requireAdmin); return app }`,
      "createApp",
    ],
    [
      "a router",
      `const usersRouter = (db: Database) => { const users = Router(); return users.get("/", listUsers) }`,
      "usersRouter",
    ],
  ])("is one where it makes %s itself", async (_, code, name) => {
    const ir = await routesModule(EXPRESS, IMPORTS, `export ${code}`)

    expect(classifiedIn(ir, "src/routes.ts", "framework:express:")).toEqual([
      `${name} framework:express:registrar high framework:express:registrar:registers-on-own`,
    ])
  })

  it.each([
    ["another package's Router", `import type { Router } from "@angular/router"`, "router: Router"],
    [
      "another package's Application",
      `import type { Application } from "pixi.js"`,
      "app: Application",
    ],
    ["a cache no type describes", "", "cache"],
  ])("is none where it is handed %s", async (_, imports, parameter) => {
    const [name] = parameter.split(":")
    const ir = await routesModule(
      imports,
      IMPORTS,
      `export function f(${parameter}) { ${name}.get("/users", listUsers) }`,
    )

    expect(classifiedIn(ir, "src/routes.ts", "framework:express:")).toEqual([])
  })

  it.each([
    ["reads a setting", `export function f(app: Express) { return app.get("env") }`],
    ["listens", `export function f(app: Express) { app.listen(3000) }`],
    ["hands a Vue app its plugins", `export default (app) => { app.use(createPinia()) }`],
    ["registers in a function it hands on", `export const f = (app) => on(() => app.get("/a", b))`],
    ["hands the app to a global", `export function f(app: Express) { console.log(app) }`],
    ["hands it to a function it is handed", `export function f(app: Express, run) { run(app) }`],
    [
      "hands on a parameter with another name",
      `import { on } from "./on"\nexport const f = (store) => { on(store) }`,
    ],
    ["serves a Hono app", `export default (app) => { app.get("/users", (c) => c.json([])) }`],
    [
      "serves a Fastify instance",
      `export default async (app, options) => { app.get("/users", async () => list(options)) }`,
    ],
  ])("is none where it only %s", async (_, code) => {
    const ir = await routesModule(`import type { Express } from "./types"`, code)

    expect(
      ir.symbols.flatMap(({ derivedBy }) =>
        derivedBy.filter((token) => token.startsWith("framework:express:")),
      ),
    ).toEqual([])
  })
})

describe("a client in a file that imports Express", () => {
  it.each([
    ["options it is handed", `(client, options) => client.get("/users", options)`],
    ["options it makes", `(client) => { const options = {}; client.get("/users", options) }`],
    ["a callback", `(client, done) => client.get("/users", (users) => done(users))`],
  ])("is no registrar where a request takes %s", async (_, code) => {
    const ir = await routesModule(EXPRESS, `const app = express()`, `export const load = ${code}`)

    expect(classifiedIn(ir, "src/routes.ts", "framework:express:")).toEqual([])
  })
})

describe("what a registrar registers", () => {
  it("names what each route and use runs ahead of its handler, in the order written", async () => {
    const symbol = await registerRoutes(
      `  app.use(requireAdmin)`,
      `  app.get("/users", audit, listUsers)`,
      `  app.route("/users/:id").all(audit).get(listUsers).delete(requireAdmin, dropUser)`,
      `  app.post(["/a", "/b"], listUsers)`,
      `  app.put(limit.path, audit, listUsers)`,
    )

    expect(symbol.middleware).toEqual([
      `"use /" requireAdmin`,
      `"get /users" audit`,
      `"all /users/:id" audit`,
      `"get /users/:id"`,
      `"delete /users/:id" requireAdmin`,
      `"post /a"`,
      `"post /b"`,
      `"put <computed>" audit`,
    ])
  })

  it.each([
    ["under an if", `if (process.env.DEBUG) app.get("/debug", audit, listUsers)`],
    ["in the else of one", `if (limit) { limit() } else { app.get("/debug", audit, listUsers) }`],
    ["in a try", `try { app.get("/debug", audit, listUsers) } catch (error) { log(error) }`],
    ["it returns", `return app.get("/debug", audit, listUsers)`],
    ["on a router of its own", `const debug = Router(); debug.get("/debug", audit, listUsers)`],
  ])("holds a registration %s", async (_, statement) => {
    expect((await registerRoutes(statement)).middleware).toEqual([`"get /debug" audit`])
  })

  it.each([
    ["typed string", `prefix: string`],
    ["typed a union of paths", `prefix: "/v1" | "/v2"`],
    ["typed paths or expressions", `prefix: (string | RegExp)[]`],
    ["defaulting to a string", `prefix = "/api"`],
  ])("takes a parameter %s for the path a use is made at", async (_, parameter) => {
    const ir = await routesModule(
      EXPRESS,
      IMPORTS,
      `export function f(app: Express, ${parameter}) { app.use(prefix, requireAdmin) }`,
    )

    expect(symbolById({ ir }, "ts:src/routes.ts#f").middleware).toEqual([
      `"use <computed>" requireAdmin`,
    ])
  })

  it.each([
    [
      "handed a parameter that may be either",
      `app.use(limit, requireAdmin)`,
      ["limit", "requireAdmin"],
    ],
    ["handed no path in an empty array", `app.use([], requireAdmin)`, ["requireAdmin"]],
  ])("names every guard of a use %s", async (_, statement, guards) => {
    expect((await registerRoutes(statement)).middleware).toEqual(
      guards.map((guard) => `"use <computed>" ${guard}`),
    )
  })

  it.each([
    [
      "in a long chain of branches",
      `(app: Express, n) { ${generatedRun(" else ", (i) => `if (n === ${i}) { app.get("/${i}", listUsers) }`)} }`,
      Array.from({ length: GENERATED_DEPTH }, (_, i) => `"get /${i}"`),
    ],
    [
      "on an app its parameter's type says among many",
      `(app: ${generatedRun(" | ", (i) => `App${i}`)} | Express) { app.get("/a", listUsers) }`,
      [`"get /a"`],
    ],
    [
      "at a path its parameter's type says among many",
      `(app: Express, at: ${generatedRun(" | ", (i) => `"/${i}"`)}) { app.use(at, audit) }`,
      [`"use <computed>" audit`],
    ],
  ])(
    "holds what it registers %s, as generated code writes",
    GENERATED_SOURCE_TEST,
    async (_, fn, middleware) => {
      const lines = [EXPRESS, IMPORTS, `export function f${fn}`]
      const ir = await scanned({ "src/routes.ts": lines }, GENERATED_SOURCE_CONFIG)

      expect(symbolById({ ir }, "ts:src/routes.ts#f").middleware).toEqual(middleware)
    },
  )

  it("calls the handlers it names, but for those it binds itself", async () => {
    const symbol = await registerRoutes(
      `  const { listUsers } = limit`,
      `  app.get("/users", requireAdmin, listUsers)`,
      `  for (const dropUser of limit.all) app.delete("/users", dropUser)`,
    )

    const resolved = symbol.calls.map((call) => call.resolved).filter((id) => id !== null)
    expect(resolved).toEqual(["ts:src/handlers.ts#requireAdmin"])
  })

  it("reads a path the module or the function holds in a const as that path", async () => {
    const ir = await routesModule(
      EXPRESS,
      IMPORTS,
      `const V1 = "/v1"`,
      `const V2 = "/v2"`,
      `export function f(app: Express) {`,
      `  const V2 = "/two"`,
      `  app.use(V1, requireAdmin)`,
      `  app.use(V2, requireAdmin)`,
      `}`,
    )

    expect(symbolById({ ir }, "ts:src/routes.ts#f").middleware).toEqual([
      `"use /v1" requireAdmin`,
      `"use /two" requireAdmin`,
    ])
  })
})

describe("the routes a registrar serves", () => {
  const REGISTRAR = [
    `import type { Express } from "express"`,
    IMPORTS,
    `export function registerRoutes(app: Express) { app.delete("/users/:id", dropUser) }`,
  ]

  const servedBy = async (...app: string[]) => {
    const ir = await scanned({ "src/routes.ts": REGISTRAR, "src/app.ts": app })
    return symbolById({ ir }, "ts:src/routes.ts#registerRoutes").routes
  }

  it.each([
    [
      "at the root of an app the module hands it",
      [`const app = express()`, `registerRoutes(app)`],
      "/users/{id}",
    ],
    [
      "under the mount of a router it is handed",
      [
        `const app = express()`,
        `const api = Router()`,
        `registerRoutes(api)`,
        `app.use("/api", api)`,
      ],
      "/api/users/{id}",
    ],
    [
      "through a function handing the app on",
      [
        `const app = express()`,
        `function registerAll(target: Express) { registerRoutes(target) }`,
        `registerAll(app)`,
      ],
      "/users/{id}",
    ],
    [
      "through one handing on an app no type describes",
      [
        `const app = express()`,
        `function registerAll(app) { registerRoutes(app) }`,
        `registerAll(app)`,
      ],
      "/users/{id}",
    ],
    [
      "through one named as a route method is",
      [
        `const app = express()`,
        `function all(target: Express) { registerRoutes(target) }`,
        `all(app)`,
      ],
      "/users/{id}",
    ],
    [
      "under a prefix no file says, where a function of the workspace makes the app",
      [`export function createApp() { const app = express(); registerRoutes(app); return app }`],
      "*/users/{id}",
    ],
  ])("are %s", async (_, app, path) => {
    const imports = [
      `import express, { type Express, Router } from "express"`,
      `import { registerRoutes } from "./routes"`,
    ]
    expect(await servedBy(...imports, ...app)).toEqual([route("DELETE", path)])
  })

  it.each([
    [
      "an import that renames it",
      `export function register(app: Express) ${REGISTERS}`,
      `import { register as registerRoutes } from "./routes"`,
      "register",
    ],
    [
      "the default import of an arrow function",
      `export default (app: Express) => ${REGISTERS}`,
      `import registerRoutes from "./routes"`,
      "<default>",
    ],
    [
      "the default import of a named function",
      `export default function register(app: Express) ${REGISTERS}`,
      `import registerRoutes from "./routes"`,
      "register",
    ],
  ])("are served through %s", async (_, code, imports, name) => {
    const ir = await scanned({
      "src/routes.ts": [EXPRESS, IMPORTS, code],
      "src/app.ts": [EXPRESS, imports, `const app = express()`, `registerRoutes(app)`],
    })

    expect(symbolById({ ir }, `ts:src/routes.ts#${name}`).routes).toEqual([route("GET", "/users")])
  })

  it("are read where CommonJS exports the app, the router and the function", async () => {
    const ir = await scanned({
      "src/routes.js": [
        `const { dropUser } = require("./handlers")`,
        `module.exports = (app) => { app.delete("/users/:id", dropUser) }`,
      ],
      "src/api.js": [
        `const express = require("express")`,
        `const registerRoutes = require("./routes")`,
        `const api = module.exports = express.Router()`,
        `registerRoutes(api)`,
      ],
      "src/app.js": [
        `const express = require("express")`,
        `const api = require("./api")`,
        `const app = module.exports = express()`,
        `app.use("/api", api)`,
      ],
    })

    expect(symbolById({ ir }, "ts:src/routes.js#<default>").routes).toEqual([
      route("DELETE", "/api/users/{id}"),
    ])
  })

  it("include those of a router it mounts, but not of one it makes under the same name", async () => {
    const USERS = [
      `import { Router } from "express"`,
      IMPORTS,
      `export const users = Router()`,
      `users.get("/:id", listUsers)`,
    ]
    const served = async (own: string) => {
      const ir = await scanned({
        "src/users.ts": USERS,
        "src/app.ts": [
          EXPRESS,
          `import { users } from "./users"`,
          `const app = express()`,
          `function mount(app: Express) { ${own}app.use("/users", users) }`,
          `mount(app)`,
        ],
      })
      return symbolById({ ir }, "ts:src/users.ts#users__get__$Zid__d0").routes
    }

    expect(await served("")).toEqual([route("GET", "/users/{id}")])
    expect(await served("const users = Router(); ")).toEqual([route("GET", "*/{id}")])
  })
})

describe("diff — a route registered in a function", () => {
  const SOURCE = "src/routes.ts"
  const registering = (...registrations: string[]) =>
    [
      EXPRESS,
      IMPORTS,
      `export function registerRoutes(app: Express) {`,
      ...registrations.map((registration) => `  app.${registration}`),
      `}`,
    ].join("\n")
  const DROP = `delete("/users/:id", requireAdmin, dropUser)`
  const LIST = `get("/users", listUsers)`

  it.each([
    [
      "loses the middleware that guards it",
      [DROP],
      [`delete("/users/:id", dropUser)`],
      { added: [`"delete /users/:id"`], removed: [`"delete /users/:id" requireAdmin`] },
    ],
    [
      "moves to another path",
      [DROP],
      [`delete("/members/:id", requireAdmin, dropUser)`],
      {
        added: [`"delete /members/:id" requireAdmin`],
        removed: [`"delete /users/:id" requireAdmin`],
      },
    ],
    ["is added", [DROP], [DROP, LIST], { added: [`"get /users"`], removed: [] }],
    ["is removed", [DROP, LIST], [DROP], { added: [], removed: [`"get /users"`] }],
  ])("is a logic change when it %s", async (_, before, after, middleware) => {
    await workspace.writeSource("src/handlers.ts", HANDLERS.join("\n"))
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      SOURCE,
      registering(...before),
      registering(...after),
    )

    const change = onlyChange(diff)
    expect(change.after.id).toBe("ts:src/routes.ts#registerRoutes")
    expect(change.delta).toMatchObject({
      logicChanged: true,
      middleware: { ...middleware, reordered: false },
    })
  })

  it("swaps the handler it calls, its middleware as it was, when another answers it", async () => {
    await workspace.writeSource("src/handlers.ts", HANDLERS.join("\n"))
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      SOURCE,
      registering(DROP),
      registering(`delete("/users/:id", requireAdmin, listUsers)`),
    )

    const { delta } = onlyChange(diff)
    expect(delta).toMatchObject({
      calls: {
        added: [{ resolved: "ts:src/handlers.ts#listUsers" }],
        removed: [{ resolved: "ts:src/handlers.ts#dropUser" }],
      },
      middleware: { added: [], removed: [] },
    })
  })
})
