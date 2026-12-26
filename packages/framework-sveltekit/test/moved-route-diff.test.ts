import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfMoveWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { svelteKitFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("sveltekit-moved-route")

const LINEUP = { languages: [langTypescriptPlugin], frameworks: [svelteKitFrameworkPlugin] }

const ENDPOINT = [
  "export async function DELETE({ params, locals }) {",
  "  if (!locals.user) return new Response(null, { status: 401 })",
  "  return remove(params.id)",
  "}",
  "",
].join("\n")

beforeEach(async () => {
  await workspace.writeSource(
    "package.json",
    JSON.stringify({ name: "app", devDependencies: { "@sveltejs/kit": "^2.40.0" } }),
  )
})

describe("a SvelteKit endpoint whose directory is renamed, its body as it was", () => {
  const FROM = "src/routes/api/orders/[id]/+server.ts"

  it("changes its route where the directories spell another path", async () => {
    const to = "src/routes/api/admin/orders/[id]/+server.ts"
    const { diff } = await diffOfMoveWith(workspace, LINEUP, FROM, to, ENDPOINT)

    expect(diff.symbols).toMatchObject([
      {
        status: "moved+changed",
        before: { routes: [{ protocol: "http", method: "DELETE", path: "/api/orders/{id}" }] },
        after: { routes: [{ protocol: "http", method: "DELETE", path: "/api/admin/orders/{id}" }] },
        delta: { routesChanged: true, logicChanged: false },
      },
    ])
  })

  it("only moves into a group, which is no segment", async () => {
    const to = "src/routes/(shop)/api/orders/[id]/+server.ts"
    const { diff } = await diffOfMoveWith(workspace, LINEUP, FROM, to, ENDPOINT)

    expect(diff.symbols).toMatchObject([{ status: "moved" }])
  })
})
