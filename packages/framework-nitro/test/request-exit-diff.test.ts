import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith, scanWith } from "@aburi/test-harness"
import { onlyChange, symbolById, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { nitroFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("nitro-diff")

const lineup = { languages: [langTypescriptPlugin], frameworks: [nitroFrameworkPlugin] }

beforeEach(async () => {
  await workspace.writeSource(
    "package.json",
    JSON.stringify({ name: "app", private: true, dependencies: { nuxt: "^4.7.0" } }),
  )
})

const ROUTE = "server/api/invoices/[id].delete.ts"
const HANDLER = `ts:${ROUTE}#<default>`

const route = (...checks: string[]) =>
  [
    "export default defineEventHandler(async (event) => {",
    "  const user = await getUser(event)",
    ...checks,
    '  return deleteInvoice(getRouterParam(event, "id"))',
    "})",
    "",
  ].join("\n")

const CHECKS = [
  '  if (!user) return sendRedirect(event, "/login")',
  "  if (!user.isAdmin) throw createError({ statusCode: 403 })",
]

describe("a check that ends a Nitro request", () => {
  it("is a guard, whether it throws createError() or returns sendRedirect()", async () => {
    await workspace.writeSource(ROUTE, route(...CHECKS))
    const scanned = await scanWith(workspace.root, lineup)

    const guards = symbolById(scanned, HANDLER).rules.filter((rule) => rule.type === "guard")
    expect(guards.map((rule) => rule.condition)).toEqual(["!user", "!user.isAdmin"])
  })

  it("reports removing the checks as a logic change of the route", async () => {
    const { diff } = await diffOfEditWith(workspace, lineup, ROUTE, route(...CHECKS), route())

    const change = onlyChange(diff)
    expect(change.after).toMatchObject({ id: HANDLER, extKind: "framework:nitro:route" })
    expect(change.delta).toMatchObject({ logicChanged: true, apiChanged: false })
  })
})

const GUARDED = "server/api/reports.get.ts"

const guarded = (...onRequest: string[]) =>
  [
    'import { requireAdmin, requireUser } from "../utils/auth"',
    "export default defineEventHandler({",
    `  onRequest: [${onRequest.join(", ")}],`,
    "  handler: async (event) => listReports(event),",
    "})",
    "",
  ].join("\n")

describe("what an object handler runs ahead of it", () => {
  it("reports one taken out as the route's middleware removed", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      GUARDED,
      guarded("requireUser", "requireAdmin"),
      guarded("requireUser"),
    )

    const change = onlyChange(diff)
    expect(change.after).toMatchObject({ extKind: "framework:nitro:route" })
    expect(change.delta).toMatchObject({
      logicChanged: true,
      middleware: { added: [], removed: ["requireAdmin"] },
    })
  })
})
