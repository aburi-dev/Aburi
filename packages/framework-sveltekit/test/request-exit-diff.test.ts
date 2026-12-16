import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith, scanWith } from "@aburi/test-harness"
import { onlyChange, symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { svelteKitFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("sveltekit-diff")

const lineup = { languages: [langTypescriptPlugin], frameworks: [svelteKitFrameworkPlugin] }

const PAGE = "src/routes/admin/+page.server.ts"
const LOAD = "ts:src/routes/admin/+page.server.ts#load"

const page = (...checks: string[]) =>
  [
    'import { error, invalid, redirect } from "@sveltejs/kit"',
    "export async function load({ locals, params }) {",
    ...checks,
    "  return { report: await loadReport(params.id) }",
    "}",
    "",
  ].join("\n")

const CHECKS = [
  '  if (!locals.user) redirect(303, "/login")',
  '  if (!locals.user.isAdmin) error(403, "Forbidden")',
  '  if (params.id.length > 8) invalid("id too long")',
]

describe("a call that ends a SvelteKit request", () => {
  it("makes each `if` around one a guard", async () => {
    await workspace.writeSource(PAGE, page(...CHECKS))
    const scanned = await scanWith(workspace.root, lineup)

    const guards = symbolById(scanned, LOAD).rules.filter((rule) => rule.type === "guard")
    expect(guards.map((rule) => rule.condition)).toEqual([
      "!locals.user",
      "!locals.user.isAdmin",
      "params.id.length > 8",
    ])
  })

  it("reports removing the checks as a logic change of the load", async () => {
    const { diff } = await diffOfEditWith(workspace, lineup, PAGE, page(...CHECKS), page())

    const change = onlyChange(diff)
    expect(change.after).toMatchObject({
      id: LOAD,
      extKind: "framework:sveltekit:page-server-load",
    })
    expect(change.delta).toMatchObject({ logicChanged: true, apiChanged: false })
  })
})

const HOOKS = "src/hooks.server.ts"

const hooks = (...handles: string[]) =>
  [
    'import { sequence } from "@sveltejs/kit/hooks"',
    'import { authenticate, logging } from "$lib/server/handles"',
    `export const handle = sequence(${handles.join(", ")})`,
    "",
  ].join("\n")

describe("a handle sequence() composes", () => {
  it("reports one taken out as the handle's middleware removed", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      HOOKS,
      hooks("authenticate", "logging"),
      hooks("logging"),
    )

    const change = onlyChange(diff)
    expect(change.after).toMatchObject({ extKind: "framework:sveltekit:handle" })
    expect(change.delta).toMatchObject({
      logicChanged: true,
      middleware: { added: [], removed: ["authenticate"] },
    })
  })
})
