import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { onlyChange, useScratchWorkspace } from "@aburi/test-support"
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

  const IMPORTS = 'import { list, requireAdmin, requireUser } from "../utils/auth"'

  it.each<[string, string, string]>([
    [
      "a guard defineValidatedHandler's middleware loses",
      "export default defineValidatedHandler({ middleware: [requireUser, requireAdmin], handler: list })",
      "export default defineValidatedHandler({ middleware: [requireUser], handler: list })",
    ],
    [
      "a guard a definer nested in a cached one loses",
      "export default defineCachedEventHandler(defineEventHandler({ onRequest: [requireUser], handler: list }), { maxAge: 60 })",
      "export default defineCachedEventHandler(defineEventHandler({ handler: list }), { maxAge: 60 })",
    ],
    [
      "a WebSocket handler's upgrade check removed",
      "export default defineWebSocketHandler({ upgrade: requireUser, message: list })",
      "export default defineWebSocketHandler({ message: list })",
    ],
    [
      "an object spread removed",
      "const guarded = { onRequest: [requireUser] }\nexport default defineEventHandler({ ...guarded, handler: list })",
      "const guarded = { onRequest: [requireUser] }\nexport default defineEventHandler({ handler: list })",
    ],
    [
      "an app's own wrapper swapped for a plain definer",
      "export default defineProtectedHandler(list)",
      "export default defineEventHandler(list)",
    ],
    [
      "an option of an app's own wrapper",
      'export default defineProtectedHandler(list, { role: "admin" })',
      'export default defineProtectedHandler(list, { role: "user" })',
    ],
    [
      "an option a wrapper is handed ahead of the handler",
      'export default defineProtectedHandler({ role: "admin" })(defineEventHandler(async () => 1))',
      'export default defineProtectedHandler({ role: "user" })(defineEventHandler(async () => 1))',
    ],
    [
      "an option of a guard a wrapper is handed beside the handler",
      'export default defineProtectedHandler(list, guard("x")("admin"))',
      'export default defineProtectedHandler(list, guard("x")("user"))',
    ],
  ])("reports %s as a logic change of the route", async (_case, before, after) => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      GUARDED,
      `${IMPORTS}\n${before}\n`,
      `${IMPORTS}\n${after}\n`,
    )

    const change = onlyChange(diff)
    expect(change.after).toMatchObject({ extKind: "framework:nitro:route" })
    expect(change.delta.logicChanged).toBe(true)
  })
})
