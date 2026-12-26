import { mkdir, readFile, rename } from "node:fs/promises"
import { dirname, join } from "node:path"
import {
  commitAll,
  gitTestEnv,
  headings,
  initRepository,
  sectionOf,
  useScratchWorkspace,
} from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { EXIT } from "../../src"
import { defaultOutput } from "../workspace"
import { removeWorktreeTempDirs, runBin, useBuiltBin } from "./bin"

const workspace = useScratchWorkspace("moved-route")

const FROM = "app/api/orders/route.ts"

const HANDLER = [
  "export async function DELETE(request: Request) {",
  '  const id = new URL(request.url).searchParams.get("id")',
  "  if (id === null) return new Response(null, { status: 400 })",
  "  return Response.json(await cancel(id))",
  "}",
  "",
].join("\n")

useBuiltBin()

beforeEach(async () => {
  await workspace.writeSource(
    "package.json",
    '{"name":"shop","private":true,"dependencies":{"next":"^16.0.0"}}\n',
  )
  await workspace.writeSource(
    "aburi.json",
    '{"languages":["lang-typescript"],"frameworks":["framework-next"]}\n',
  )
  await workspace.writeSource(FROM, HANDLER)
  await initRepository(workspace.root)
  await commitAll(workspace.root, "base")
  return () => removeWorktreeTempDirs(workspace.root)
})

async function diffOfMoveTo(to: string) {
  await mkdir(dirname(join(workspace.root, to)), { recursive: true })
  await rename(join(workspace.root, FROM), join(workspace.root, to))
  await commitAll(workspace.root, "move")
  const run = await runBin(
    workspace.root,
    ["diff", "HEAD~1..HEAD", "--fail-on", "api-changed"],
    gitTestEnv(workspace.root),
  )
  return { run, report: await readFile(defaultOutput(workspace.root, "diff.md"), "utf8") }
}

describe("aburi diff — a route handler whose file moved, its code untouched", () => {
  it("reports the route it left and the one it took under API changes, and trips an api-changed gate", async () => {
    const { run, report } = await diffOfMoveTo("app/api/admin/orders/route.ts")

    expect(run.code, run.stderr).toBe(EXIT.GATE)
    expect(run.stderr).toContain("ts:app/api/admin/orders/route.ts#DELETE")
    expect(sectionOf(report, "## ⚠ API changes").join("\n")).toContain(
      [
        "```diff",
        "- route      HTTP DELETE /api/orders",
        "+ route      HTTP DELETE /api/admin/orders",
        "```",
      ].join("\n"),
    )
  })

  it("reports a move alone where the path is the same, as into a route group", async () => {
    const { run, report } = await diffOfMoveTo("app/api/(shop)/orders/route.ts")

    expect(run.code, run.stderr).toBe(EXIT.SUCCESS)
    expect(headings(report)).toEqual(["## 🔀 Moved"])
  })
})
