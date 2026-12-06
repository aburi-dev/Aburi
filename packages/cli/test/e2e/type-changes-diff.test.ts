import { readFile } from "node:fs/promises"
import {
  commitAll,
  gitTestEnv,
  initRepository,
  sectionOf,
  useScratchWorkspace,
} from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { EXIT } from "../../src"
import { defaultOutput } from "../workspace"
import { removeWorktreeTempDirs, runBin, useBuiltBin } from "./bin"

const workspace = useScratchWorkspace("type-changes")

const invoices = (models: readonly string[], total = "dto.amount") =>
  [
    ...models,
    "",
    "export function create(dto: CreateInvoiceDto): Invoice {",
    `  return { id: "1", amount: ${total} }`,
    "}",
    "",
  ].join("\n")

const BASE_MODELS = [
  "export interface Invoice { id: string; amount: number }",
  'export type Status = "draft" | "paid"',
  "export class CreateInvoiceDto { amount!: number; note!: string }",
]

const HEAD_MODELS = [
  "export interface Invoice { id: string; amount?: number; currency: string }",
  'export type Status = "draft" | "paid" | "void"',
  "export class CreateInvoiceDto { amount!: number }",
]

useBuiltBin()

beforeEach(async () => {
  await workspace.writeSource("package.json", '{"name":"billing","private":true}\n')
  await workspace.writeSource("aburi.json", '{"languages":["lang-typescript"]}\n')
  await workspace.writeSource("src/invoice.ts", invoices(BASE_MODELS))
  await initRepository(workspace.root)
  await commitAll(workspace.root, "base")
  await workspace.writeSource("src/invoice.ts", invoices(HEAD_MODELS))
  await commitAll(workspace.root, "models")
  await workspace.writeSource("src/invoice.ts", invoices(HEAD_MODELS, "dto.amount * 100"))
  await commitAll(workspace.root, "logic")
  return () => removeWorktreeTempDirs(workspace.root)
})

function diff(range: string, failOn: string) {
  return runBin(workspace.root, ["diff", range, "--fail-on", failOn], gitTestEnv(workspace.root))
}

describe("aburi diff — data models whose members changed", () => {
  it("reports each member under Type changes and trips a shape-changed gate", async () => {
    const run = await diff("HEAD~2..HEAD~1", "shape-changed")
    expect(run.code, run.stderr).toBe(EXIT.GATE)
    expect(run.stderr).toContain("--fail-on shape-changed tripped (observed: 3 shape-changed)")
    expect(run.stderr).toContain("ts:src/invoice.ts#Invoice")

    const report = await readFile(defaultOutput(workspace.root, "diff.md"), "utf8")
    expect(report.split("\n").filter((line) => line.startsWith("## "))).toEqual([
      "## 🧬 Type changes",
    ])
    const section = sectionOf(report, "## 🧬 Type changes").join("\n")
    expect(section).toContain("<summary>3 types (members added, removed or edited)</summary>")
    expect(section).toContain(
      [
        "### `Invoice` *(interface)*",
        "**File**: `src/invoice.ts:1`",
        "**Named by**: 1 signature in 1 file",
        "",
        "```diff",
        "- member     amount: number",
        "+ member     amount?: number",
        "+ member     currency: string",
        "```",
      ].join("\n"),
    )
    expect(section).toContain('+ member     | "void"')
    expect(section).toContain("- member     note!: string")
    expect(section).toContain("**Named by**: no signature")
  })

  it.each([
    [
      "a gate on the code's own axes over the data models",
      "HEAD~2..HEAD~1",
      "api-changed,logic-changed",
      EXIT.SUCCESS,
    ],
    ["a gate on changed over them", "HEAD~2..HEAD~1", "changed", EXIT.GATE],
    [
      "a shape-changed gate over a logic change alone",
      "HEAD~1..HEAD",
      "shape-changed",
      EXIT.SUCCESS,
    ],
  ])("gives the gate's verdict for %s", async (_, range, failOn, code) => {
    const run = await diff(range, failOn)
    expect(run.code, run.stderr).toBe(code)
  })
})
