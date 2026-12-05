import { readFile } from "node:fs/promises"
import { commitAll, gitTestEnv, initRepository, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { EXIT } from "../../src"
import { defaultOutput } from "../workspace"
import { removeWorktreeTempDirs, runBin, useBuiltBin } from "./bin"

const workspace = useScratchWorkspace("diff-impact")

const money = (guard: string) =>
  [
    "export function roundCents(amount: number): number {",
    `  if (${guard}) throw new RangeError("amount")`,
    "  return Math.round(amount * 100) / 100",
    "}",
    "",
    "export function addTax(amount: number): number {",
    `  if (${guard}) return 0`,
    "  return roundCents(amount * 1.1)",
    "}",
    "",
    "export function discount(amount: number): number {",
    `  if (${guard}) return amount`,
    "  return roundCents(amount * 0.9)",
    "}",
    "",
  ].join("\n")

const CHECKOUT = [
  'import { addTax, discount } from "./money"',
  "export function checkoutTotal(amount: number): number {",
  "  return addTax(discount(amount))",
  "}",
  "",
].join("\n")

useBuiltBin()

beforeEach(async () => {
  await workspace.writeSource("package.json", '{"name":"shop","private":true}\n')
  await workspace.writeSource("aburi.json", '{"languages":["lang-typescript"]}\n')
  await workspace.writeSource("src/checkout.ts", CHECKOUT)
  await workspace.writeSource("src/money.ts", money("amount < 0"))
  await initRepository(workspace.root)
  await commitAll(workspace.root, "c1")
  await workspace.writeSource("src/money.ts", money("amount <= 0"))
  await commitAll(workspace.root, "c2")
  return () => removeWorktreeTempDirs(workspace.root)
})

async function diffMd(...flags: string[]): Promise<string> {
  const run = await runBin(
    workspace.root,
    ["diff", "HEAD~1..HEAD", ...flags],
    gitTestEnv(workspace.root),
  )
  expect(run.code, run.stderr).toBe(EXIT.SUCCESS)
  return readFile(defaultOutput(workspace.root, "diff.md"), "utf8")
}

describe("aburi diff — who a change reaches", () => {
  it("says who calls each changed Symbol, and opens with the overview", async () => {
    const report = await diffMd()
    expect(report).toContain("## 📋 Overview")
    expect(report).toContain(
      "### `addTax` *(function)*\n**File**: `src/money.ts:6`\n**Callers**: 1 in 1 file\n**Entry points**: `checkoutTotal`\n",
    )
  })

  it("keeps the callers when the size cap leaves the overview out", async () => {
    const full = await diffMd()
    const report = await diffMd("--max-bytes", String(Buffer.byteLength(full, "utf8") - 1))
    expect(report).not.toContain("## 📋 Overview")
    expect(report).toContain("**Callers**: 1 in 1 file")
  })
})
