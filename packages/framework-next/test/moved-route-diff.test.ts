import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfMoveWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { nextFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("next-moved-route")

const LINEUP = { languages: [langTypescriptPlugin], frameworks: [nextFrameworkPlugin] }

const HANDLER = [
  "export async function DELETE(request: Request) {",
  '  const id = new URL(request.url).searchParams.get("id")',
  "  if (id === null) return new Response(null, { status: 400 })",
  "  return Response.json(await cancel(id))",
  "}",
  "",
].join("\n")

describe("a Next.js route handler whose directory is renamed, its body as it was", () => {
  it.each([
    ["app/api/orders/route.ts", "app/api/admin/orders/route.ts", "moved+changed"],
    ["app/api/orders/route.ts", "app/api/(shop)/orders/route.ts", "moved"],
  ])("from %s to %s is %s", async (from, to, status) => {
    const { diff } = await diffOfMoveWith(workspace, LINEUP, from, to, HANDLER)

    expect(diff.symbols).toMatchObject([{ status }])
  })
})
