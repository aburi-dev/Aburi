import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"
import { expressFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("express-endpoints")

const route = (method: string, path: string) => ({ protocol: "http", method, path })

describe("scan — the routes Express registrations serve", () => {
  let ir: IR

  beforeEach(async () => {
    await workspace.writeSource(
      "src/users.ts",
      [
        `import { Router } from "express"`,
        `export const router = Router()`,
        `router.get("/:id", (req, res) => res.json({}))`,
        `router.route("/").get(list).post(create)`,
        `function list() {}`,
        `function create() {}`,
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/app.ts",
      [
        `import express from "express"`,
        `import { router as users } from "./users"`,
        `const app = express()`,
        `app.use("/api", users)`,
        `app.use(["/v1", "/v2"], users)`,
        `app.all("/health", (req, res) => res.end())`,
        `app.get(/^\\/legacy/, (req, res) => res.end())`,
        `app.get("/files/*", (req, res) => res.end())`,
      ].join("\n"),
    )
    ;({ ir } = await scanWith(workspace.root, {
      languages: [langTypescriptPlugin],
      frameworks: [expressFrameworkPlugin],
    }))
  })

  const routesOf = (id: string) => ir.symbols.find((symbol) => symbol.id === id)?.routes

  it("serves a router's route under each path the app mounts the router at", () => {
    expect(routesOf("ts:src/users.ts#router__get__$Zid__d0")).toEqual([
      route("GET", "/api/{id}"),
      route("GET", "/v1/{id}"),
      route("GET", "/v2/{id}"),
    ])
  })

  it("serves each method of a .route() chain at the path .route() names", () => {
    expect(routesOf("ts:src/users.ts#router__post__$__d0")).toEqual([
      route("GET", "/api"),
      route("POST", "/api"),
      route("GET", "/v1"),
      route("POST", "/v1"),
      route("GET", "/v2"),
      route("POST", "/v2"),
    ])
  })

  it.each([
    ["app.all as every method", "ts:src/app.ts#app__all__$health__d0", [route("*", "/health")]],
    [
      "a trailing * as a rest parameter",
      "ts:src/app.ts#app__get__$files$___d0",
      [route("GET", "/files/{...}")],
    ],
  ])("serves %s", (_, id, routes) => {
    expect(routesOf(id)).toEqual(routes)
  })

  it("serves nothing at a path written as a regular expression, and nothing on a mount", () => {
    const declaring = ir.symbols.filter(
      (symbol) => symbol.source.file === "src/app.ts" && symbol.routes !== undefined,
    )
    expect(declaring.map((symbol) => symbol.id).sort()).toEqual([
      "ts:src/app.ts#app__all__$health__d0",
      "ts:src/app.ts#app__get__$files$___d0",
    ])
  })
})

describe("scan — where Express serves a router it mounts", () => {
  const USERS = [
    `import { Router } from "express"`,
    `export const router = Router()`,
    `router.get("/:id", (req, res) => res.json({}))`,
  ].join("\n")

  /** The paths the users router's one route is served at, with `src/app.ts` written as given. */
  async function servedAt(app: readonly string[], files: Record<string, string> = {}) {
    await workspace.writeSource("src/users.ts", USERS)
    await workspace.writeSource("src/app.ts", app.join("\n"))
    for (const [path, source] of Object.entries(files)) await workspace.writeSource(path, source)
    const { ir } = await scanWith(workspace.root, {
      languages: [langTypescriptPlugin],
      frameworks: [expressFrameworkPlugin],
    })
    const registration = ir.symbols.find(
      (symbol) => symbol.id === "ts:src/users.ts#router__get__$Zid__d0",
    )
    return registration?.routes?.map((each) => each.path)
  }

  const APP = [
    `import express from "express"`,
    `import { router as users } from "./users"`,
    `const app = express()`,
  ]

  it.each([
    ["a path the module spells", [`app.use("/api", users)`], ["/api/{id}"]],
    ["no path", [`app.use(users)`], ["/{id}"]],
    [
      "a path, then a guard the module writes",
      [`function auth(req, res, next) { next() }`, `app.use("/api", auth, users)`],
      ["/api/{id}"],
    ],
    [
      "a guard the module writes, then the router",
      [`function auth(req, res, next) { next() }`, `app.use(auth, users)`],
      ["/{id}"],
    ],
    [
      "a const the module binds to a path",
      [`const PREFIX = "/api"`, `app.use(PREFIX, users)`],
      ["/api/{id}"],
    ],
    [
      "a name an import binds",
      [`import { PREFIX } from "./config"`, `app.use(PREFIX, users)`],
      ["*/{id}"],
    ],
    ["a template's substitution", ["const v = 1", `app.use(\`/\${v}/api\`, users)`], ["*/{id}"]],
    ["a concatenation", ["const v = 1", `app.use("/api/" + v, users)`], ["*/{id}"]],
    [
      "a path Express reads as a pattern the route grammar has no spelling for",
      [`app.use("/:lang?/api", users)`],
      ["*/{id}"],
    ],
    ["a regular expression", [`app.use(/^\\/api/, users)`], ["*/{id}"]],
    [
      "an array with an entry the module does not spell",
      ["const v = 1", `app.use([\`/\${v}\`, "/v2"], users)`],
      ["*/{id}", "/v2/{id}"],
    ],
    [
      "a statement inside a function",
      [`export function createApp() { app.use("/api", users) }`],
      ["*/{id}"],
    ],
  ])("serves a router mounted through %s", async (_, lines, paths) => {
    expect(await servedAt([...APP, ...lines])).toEqual(paths)
  })

  it("serves a router at the paths a namespace import's member is mounted at", async () => {
    expect(
      await servedAt([
        `import express from "express"`,
        `import * as users from "./users"`,
        `const app = express()`,
        `app.use("/api", users.router)`,
      ]),
    ).toEqual(["/api/{id}"])
  })

  it("joins the prefixes of a router mounted within a router", async () => {
    expect(
      await servedAt(
        [
          `import express from "express"`,
          `import { api } from "./api"`,
          `const app = express()`,
          `app.use("/api", api)`,
        ],
        {
          "src/api.ts": [
            `import { Router } from "express"`,
            `import { router as users } from "./users"`,
            `export const api = Router()`,
            `api.use("/users", users)`,
          ].join("\n"),
        },
      ),
    ).toEqual(["/api/users/{id}"])
  })

  it("serves the routes a file registers on a router it imports where that router is mounted", async () => {
    await workspace.writeSource(
      "src/more.ts",
      [`import { router } from "./users"`, `router.get("/list", (req, res) => res.json([]))`].join(
        "\n",
      ),
    )
    await servedAt([...APP, `app.use("/api", users)`])
    const { ir } = await scanWith(workspace.root, {
      languages: [langTypescriptPlugin],
      frameworks: [expressFrameworkPlugin],
    })
    expect(
      ir.symbols.find((symbol) => symbol.source.file === "src/more.ts" && symbol.routes)?.routes,
    ).toEqual([route("GET", "/api/list")])
  })

  it.each([
    ["a client's call", [`import axios from "axios"`, `axios.get("/api/items", (res) => res)`]],
    ["a call on a receiver no file binds", [`$.get("/api/items", (data) => data)`]],
    [
      "an app a factory the plugin does not know makes",
      [
        `import { createApp } from "./factory"`,
        `const server = createApp()`,
        `server.get("/api/items", (req, res) => res.end())`,
      ],
    ],
  ])("declares no route for %s in a module that imports express", async (_, lines) => {
    await workspace.writeSource(
      "src/client.ts",
      [`import express from "express"`, ...lines].join("\n"),
    )
    const { ir } = await scanWith(workspace.root, {
      languages: [langTypescriptPlugin],
      frameworks: [expressFrameworkPlugin],
    })
    expect(ir.symbols.filter((symbol) => symbol.routes !== undefined)).toEqual([])
  })
})
