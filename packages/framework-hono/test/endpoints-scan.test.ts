import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWithoutWarnings } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"
import { honoFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("hono-endpoints")

const lineup = { languages: [langTypescriptPlugin], frameworks: [honoFrameworkPlugin] }

const route = (method: string, path: string) => ({ protocol: "http", method, path })

describe("scan — where Hono serves each route", () => {
  let ir: IR

  beforeEach(async () => {
    await workspace.writeSource(
      "src/books.ts",
      [
        `import { Hono } from "hono"`,
        `const books = new Hono()`,
        `  .get("/", (c) => c.json([]))`,
        `  .get("/:id", (c) => c.json({}))`,
        `  .put(update)`,
        `export default books`,
        `function update() {}`,
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/index.ts",
      [
        `import { Hono } from "hono"`,
        `import books from "./books"`,
        `const PREFIX = "/admin"`,
        `const app = new Hono().basePath("/api")`,
        `const v1 = app.basePath("/v1")`,
        `app.route("/books", books)`,
        `app.get("/users/:id?", show)`,
        `app.all("/health", show)`,
        `app.on("PURGE", ["/cache", "/cdn"], show)`,
        `app.get("/files/*", show)`,
        `app.get("/post/:id{[0-9]+}", show)`,
        `app.get(PREFIX, show)`,
        `app.get(\`/\${section}\`, show)`,
        `v1.get("/me", show)`,
        `export default app`,
        `function show() {}`,
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/orphan.ts",
      [
        `import { Hono } from "hono"`,
        `const orphan = new Hono()`,
        `orphan.get("/x", (c) => c.text("x"))`,
      ].join("\n"),
    )
    ir = await scanWithoutWarnings(workspace.root, lineup)
  })

  const routesOf = (id: string) => symbolById({ ir }, id).routes

  it("serves a sub-app's routes under the path the app mounts it at, behind the app's base path", () => {
    expect(routesOf("ts:src/books.ts#books")).toEqual([
      route("GET", "/api/books"),
      route("GET", "/api/books/{id}"),
      route("PUT", "/api/books/{id}"),
    ])
  })

  it.each([
    ["app__get__$users$Zid___d0", [route("GET", "/api/users"), route("GET", "/api/users/{id}")]],
    ["app__all__$health__d0", [route("*", "/api/health")]],
    ["app__on__show__d0", [route("PURGE", "/api/cache"), route("PURGE", "/api/cdn")]],
    ["app__get__$files$___d0", [route("GET", "/api/files/{...}")]],
    ["app__get__PREFIX$show__d0", [route("GET", "/api/admin")]],
    ["v1__get__$me__d0", [route("GET", "/api/v1/me")]],
  ])("serves `%s` at each path its registration spells", (name, routes) => {
    expect(routesOf(`ts:src/index.ts#${name}`)).toEqual(routes)
  })

  it.each([
    ["a parameter its pattern narrows", "ts:src/index.ts#app__get__$post$Zid__0_9_____d0"],
    ["a path computed at run time", "ts:src/index.ts#app__get__show__d0"],
  ])("serves no route at %s", (_label, id) => {
    expect(routesOf(id)).toBeUndefined()
  })

  it("serves an app that no module serves or mounts under a prefix no file says", () => {
    expect(routesOf("ts:src/orphan.ts#orphan__get__$x__d0")).toEqual([route("GET", "*/x")])
  })
})

describe("scan — the app a module hands a runtime is served from the root", () => {
  it.each([
    ["export default app", "export-default"],
    ["export { app as default }", "export-default"],
    ["export default { fetch: app.fetch, port: 3000 }", "fetch"],
    [
      "export default { async fetch(req: Request) { return app.fetch(req) }, scheduled() {} }",
      "fetch",
    ],
    ["serve(app)", "serve"],
    ["serve({ fetch: app.fetch, port: 3000 })", "serve"],
    ["Deno.serve(app.fetch)", "Deno.serve"],
    ["Bun.serve({ fetch: app.fetch.bind(app) })", "Bun.serve"],
    ["export const GET = handle(app)", "handle"],
    ["export default handle(app)", "handle"],
  ])("`%s`", async (served, how) => {
    await workspace.writeSource(
      "src/index.ts",
      [
        `import { Hono } from "hono"`,
        `import { serve } from "@hono/node-server"`,
        `import { handle } from "hono/vercel"`,
        `const app = new Hono()`,
        `app.get("/x", (c) => c.text("x"))`,
        served,
      ].join("\n"),
    )
    const scanned = await scanWithoutWarnings(workspace.root, lineup)

    expect(symbolById({ ir: scanned }, "ts:src/index.ts#app").derivedBy).toContain(
      `framework:hono:entry:${how}`,
    )
    expect(symbolById({ ir: scanned }, "ts:src/index.ts#app__get__$x__d0").routes).toEqual([
      route("GET", "/x"),
    ])
  })
})
