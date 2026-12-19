import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { onlyChange, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { honoFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("hono-route-middleware")

const lineup = { languages: [langTypescriptPlugin], frameworks: [honoFrameworkPlugin] }

const routes = (...middleware: string[]) =>
  [
    `import { Hono } from "hono"`,
    `import { audit, requireAdmin } from "./middleware"`,
    `export const app = new Hono()`,
    `app.get("/users", ${[...middleware, "(c) => c.json([])"].join(", ")})`,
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
