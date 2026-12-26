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

  it("names a route by its method and path, as the Slice it is drawn in is headed", async () => {
    const app = (handler: string) =>
      [
        'import express from "express"',
        'import { place } from "./orders"',
        "const app = express()",
        `app.post("/orders", async (req, res) => { ${handler} })`,
        "",
      ].join("\n")
    const orders = (guard: string) =>
      [
        "export function place(id: string): string {",
        `  if (${guard}) throw new RangeError("id")`,
        "  return id",
        "}",
        "",
      ].join("\n")
    await workspace.writeSource(
      "package.json",
      '{"name":"shop","private":true,"dependencies":{"express":"^5.0.0"}}\n',
    )
    await workspace.writeSource(
      "aburi.json",
      '{"languages":["lang-typescript"],"frameworks":["framework-express"]}\n',
    )
    await workspace.writeSource("src/app.ts", app("res.json(place(req.body.id))"))
    await workspace.writeSource("src/orders.ts", orders('id === ""'))
    await commitAll(workspace.root, "c3")
    await workspace.writeSource("src/app.ts", app("if (req.body.id) res.json(place(req.body.id))"))
    await workspace.writeSource("src/orders.ts", orders("id.length === 0"))
    await commitAll(workspace.root, "c4")

    const report = await diffMd()
    expect(report).toContain(
      "**Callers**: 1 in 1 file · 1 changed here\n**Entry points**: `POST /orders`\n",
    )
    expect(report).toContain("### `POST /orders` (2 symbols)")
  })

  it("counts who builds a class as its constructor's callers, and draws the two together", async () => {
    const errors = (parameters: string) =>
      `export class GitError extends Error {\n  constructor(${parameters}) {\n    super("git")\n  }\n}\n`
    const run = (args: string) =>
      `import { GitError } from "./errors"\n\nexport function run(code: number): void {\n  if (code !== 0) throw new GitError(${args})\n}\n`
    await workspace.writeSource("src/errors.ts", errors("message: string"))
    await workspace.writeSource("src/run.ts", run('"failed"'))
    await commitAll(workspace.root, "c3")
    await workspace.writeSource("src/errors.ts", errors("args: string, code: number"))
    await workspace.writeSource("src/run.ts", run('"failed", code'))
    await commitAll(workspace.root, "c4")

    const report = await diffMd()
    expect(report).toContain(
      "### `GitError.constructor` *(constructor)*\n**File**: `src/errors.ts:2`\n**Callers**: 1 in 1 file · 1 changed here\n**Entry points**: `run`\n",
    )
    expect(report).toMatch(/^- `run` — .*\n(?: {2}- .*\n)* {2}- `GitError\.constructor` — /m)
  })

  it("keeps the callers when the size cap leaves the overview out", async () => {
    const full = await diffMd()
    const report = await diffMd("--max-bytes", String(Buffer.byteLength(full, "utf8") - 1))
    expect(report).not.toContain("## 📋 Overview")
    expect(report).toContain("**Callers**: 1 in 1 file")
  })
})
