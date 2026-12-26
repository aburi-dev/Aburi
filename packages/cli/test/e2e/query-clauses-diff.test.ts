import { readFile } from "node:fs/promises"
import { commitAll, gitTestEnv, initRepository, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { EXIT } from "../../src"
import { defaultOutput } from "../workspace"
import { removeWorktreeTempDirs, runBin, useBuiltBin } from "./bin"

const workspace = useScratchWorkspace("query-clauses")

const orders = (remove: string, total: string) =>
  [
    'import { PrismaClient } from "@prisma/client"',
    "const prisma = new PrismaClient()",
    "",
    "export async function removeOrder(id: string, userId: string) {",
    `  await ${remove}`,
    "}",
    "",
    "export async function total(text: string) {",
    `  await ${total}`,
    "}",
    "",
  ].join("\n")

useBuiltBin()

beforeEach(async () => {
  await workspace.writeSource("package.json", '{"name":"api","private":true}\n')
  await workspace.writeSource(
    "aburi.json",
    '{"languages":["lang-typescript"],"effects":["effects-prisma"]}\n',
  )
  await workspace.writeSource(
    "src/orders.ts",
    orders("prisma.order.deleteMany({ where: { id, userId } })", "prisma.order.count()"),
  )
  await initRepository(workspace.root)
  await commitAll(workspace.root, "c1")
  await workspace.writeSource(
    "src/orders.ts",
    orders("prisma.order.deleteMany({ where: { id } })", "prisma.$queryRawUnsafe(text)"),
  )
  await commitAll(workspace.root, "c2")
  return () => removeWorktreeTempDirs(workspace.root)
})

describe("aburi diff — a delete that loses its tenant condition", () => {
  it("names the condition, and a new raw query beside it, and stops at a logic gate", async () => {
    const run = await runBin(
      workspace.root,
      ["diff", "HEAD~1..HEAD", "--fail-on", "logic-changed"],
      gitTestEnv(workspace.root),
    )
    expect(run.code, run.stderr).toBe(EXIT.GATE)

    const report = await readFile(defaultOutput(workspace.root, "diff.md"), "utf8")
    expect(report).toContain(
      [
        "- effect     db.write prisma.order.deleteMany (…, where.userId)  base L5 [effects-prisma]",
        "+ effect     db.write prisma.order.deleteMany (…)  L5 [effects-prisma]",
      ].join("\n"),
    )
    expect(report).toContain(
      "- `prisma.$queryRawUnsafe` in `total` — `src/orders.ts:9` · `effects-plugin:prisma:raw-query`",
    )
  })
})
