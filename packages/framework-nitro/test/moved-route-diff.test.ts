import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfMoveWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { nitroFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("nitro-moved-route")

const LINEUP = { languages: [langTypescriptPlugin], frameworks: [nitroFrameworkPlugin] }

const HANDLER = [
  "export default defineEventHandler(async (event) => {",
  '  const id = getRouterParam(event, "id")',
  "  return { id }",
  "})",
  "",
].join("\n")

beforeEach(async () => {
  await workspace.writeSource(
    "package.json",
    JSON.stringify({ name: "app", private: true, dependencies: { nuxt: "^4.7.0" } }),
  )
})

describe("a Nitro handler whose file is renamed, its body as it was", () => {
  const FROM = "server/api/invoices/[id].get.ts"

  it.each([
    ["another method", "server/api/invoices/[id].delete.ts", "DELETE", "/api/invoices/{id}"],
    ["another path", "server/api/bills/[id].get.ts", "GET", "/api/bills/{id}"],
  ])("changes its route where the name says %s", async (_, to, method, path) => {
    const { diff } = await diffOfMoveWith(workspace, LINEUP, FROM, to, HANDLER)

    expect(diff.symbols).toMatchObject([
      {
        status: "moved+changed",
        before: { routes: [{ protocol: "http", method: "GET", path: "/api/invoices/{id}" }] },
        after: { routes: [{ protocol: "http", method, path }] },
        delta: { routesChanged: true, logicChanged: false },
      },
    ])
  })

  it.each([
    ["a parameter's new name", "server/api/invoices/[invoiceId].get.ts"],
    ["a group's directory, which is no segment", "server/api/(billing)/invoices/[id].get.ts"],
  ])("only moves for %s", async (_, to) => {
    const { diff } = await diffOfMoveWith(workspace, LINEUP, FROM, to, HANDLER)

    expect(diff.symbols).toMatchObject([{ status: "moved" }])
  })
})
