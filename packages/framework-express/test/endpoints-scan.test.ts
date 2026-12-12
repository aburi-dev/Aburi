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
