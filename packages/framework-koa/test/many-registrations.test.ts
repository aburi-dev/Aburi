import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { classificationGrowth, extractFile } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { koaFrameworkPlugin } from "../src/index"

const HEAD = [
  'import Koa from "koa"',
  'import Router from "@koa/router"',
  "const app = new Koa()",
  "const router = new Router()",
  "",
].join("\n")

const lines = (count: number, line: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => line(i)).join("\n")

const setup = (body: string) => `${HEAD}export function setup(on) {\n${body}\n}\n`

describe("a file of many registrations", () => {
  it.each([
    [
      "routes",
      (count: number) =>
        `${HEAD}${lines(count, (i) => `router.get("/r${i}", auth, (ctx) => f(ctx, ${i}))`)}\n`,
    ],
    [
      "routes chained in one statement",
      (count: number) =>
        `${HEAD}router${lines(count, (i) => `.get("/r${i}", auth, handlers.h${i})`)}\n`,
    ],
    [
      "functions that register",
      (count: number) =>
        `${HEAD}${lines(count, (i) => `export function f${i}(app) { app.use(h${i}) }`)}\n`,
    ],
    [
      "routes a function registers",
      (count: number) => setup(lines(count, (i) => `router.get("/r${i}", auth, h${i})`)),
    ],
    [
      "routers within routers",
      (count: number) =>
        setup(
          `const r0 = new Router()\n${lines(count, (i) => `const r${i + 1} = new Router().get("/a", h).use("/n", r${i}.routes())`)}\non.use(r${count}.routes())`,
        ),
    ],
    [
      "texts put together from others",
      (count: number) =>
        `${HEAD}const p0 = "/a"\n${lines(count, (i) => `const p${i + 1} = p${i} + p${i}.x`)}\nrouter.get(p${count}, h)\n`,
    ],
  ])("reads nodes in proportion to its %s", async (_, module) => {
    const growth = await classificationGrowth(
      langTypescriptPlugin,
      koaFrameworkPlugin,
      "app.ts",
      module,
    )
    expect(growth).toBeLessThan(2)
  })

  it("reads a chain deeper than a reader that calls itself for each link could", async () => {
    const source = `${HEAD}router${'.get("/x", show)'.repeat(5_000)}\n`
    const { ctx, candidates } = await extractFile(langTypescriptPlugin, "app.ts", source)
    const declared = candidates.find(({ kind }) => kind === "call")

    expect(declared && koaFrameworkPlugin.classifySymbol(declared, ctx)?.routes).toHaveLength(5_000)
  })
})
