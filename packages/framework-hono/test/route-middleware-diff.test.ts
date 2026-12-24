import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { onlyChange, soleChange, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { honoFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("hono-route-middleware")

const lineup = { languages: [langTypescriptPlugin], frameworks: [honoFrameworkPlugin] }

const routes = (...middleware: string[]) =>
  registering(`app.get("/users", ${[...middleware, "(c) => c.json([])"].join(", ")})`)

const registering = (registration: string) =>
  [
    `import { Hono } from "hono"`,
    `import { audit, requireAdmin } from "./middleware"`,
    `export const app = new Hono()`,
    registration,
    "",
  ].join("\n")

describe("diff — a Hono route's middleware", () => {
  it.each([
    ["removed", ["requireAdmin"], [], { added: [], removed: ["requireAdmin"], reordered: false }],
    ["added", [], ["audit"], { added: ["audit"], removed: [], reordered: false }],
    [
      "reordered",
      ["requireAdmin", "audit"],
      ["audit", "requireAdmin"],
      { added: [], removed: [], reordered: true },
    ],
  ])("is a logic change when one is %s", async (_edit, before, after, middleware) => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/app.ts",
      routes(...before),
      routes(...after),
    )

    const change = onlyChange(diff)
    expect(change.after.id).toBe("ts:src/app.ts#app__get__$users__d0")
    expect(change.delta).toMatchObject({ logicChanged: true, middleware })
  })
})

describe("diff — a Hono route whose parameter is renamed", () => {
  it("is one Symbol that lost its middleware", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/app.ts",
      registering(`app.delete("/users/:id", requireAdmin, (c) => c.body(null, 204))`),
      registering(`app.delete("/users/:userId", (c) => c.json({}))`),
    )

    expect(soleChange(diff.symbols, "moved+changed")).toMatchObject({
      throughRoutes: 1,
      delta: { middleware: { added: [], removed: ["requireAdmin"], reordered: false } },
    })
    expect(diff.summary).toMatchObject({ added: 0, removed: 0 })
  })
})

describe("diff — the middleware of a chain registering several routes", () => {
  const chain = (...routes: string[]) =>
    [
      `import { Hono } from "hono"`,
      `import { audit, requireAdmin, requireUser } from "./middleware"`,
      `export const app = new Hono()${routes.join("")}`,
      `function list() {}`,
      "",
    ].join("\n")

  it("is a logic change when a guard moves from one route to another", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/app.ts",
      chain(`.get("/a", requireUser, requireAdmin, list)`, `.get("/b", audit, list)`),
      chain(`.get("/a", requireUser, list)`, `.get("/b", requireAdmin, audit, list)`),
    )

    const change = onlyChange(diff)
    expect(change.after.id).toBe("ts:src/app.ts#app")
    expect(change.delta).toMatchObject({
      logicChanged: true,
      middleware: {
        added: ['"get /b" requireAdmin'],
        removed: ['"get /a" requireAdmin'],
        reordered: false,
      },
    })
  })
})

describe("diff — a guard handed through a factory's handlers", () => {
  const route = (...guards: string[]) =>
    [
      `import { Hono } from "hono"`,
      `import { createFactory } from "hono/factory"`,
      `import { requireAdmin } from "./middleware"`,
      `const factory = createFactory()`,
      `export const app = new Hono()`,
      `app.delete("/users/:id", ...factory.createHandlers(${[...guards, "(c) => c.body(null)"].join(", ")}))`,
      "",
    ].join("\n")

  it("is a logic change when it is removed", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/app.ts",
      route("requireAdmin"),
      route(),
    )

    const change = onlyChange(diff)
    expect(change.after.id).toBe("ts:src/app.ts#app__delete__$users$Zid__d0")
    expect(change.delta).toMatchObject({
      logicChanged: true,
      middleware: { added: [], removed: ["requireAdmin"], reordered: false },
    })
  })
})
