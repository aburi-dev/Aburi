import { readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import {
  changeLines,
  commitAll,
  gitTestEnv,
  initRepository,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { DiffResult } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"
import { EXIT } from "../../src"
import { defaultOutput } from "../workspace"
import { removeWorktreeTempDirs, runBin, useBuiltBin } from "./bin"

const workspace = useScratchWorkspace("language-port")

const lines = (...text: string[]) => `${text.join("\n")}\n`

useBuiltBin()

beforeEach(async () => {
  await workspace.writeSource("package.json", '{"name":"billing","private":true}\n')
  await workspace.writeSource("aburi.json", '{"languages":["lang-typescript","lang-python"]}\n')
  await workspace.writeSource(
    "src/invoice_renderer.ts",
    lines(
      "export class InvoiceRenderer {",
      "  render(invoice: Invoice): string {",
      "    return format(invoice)",
      "  }",
      "}",
      "export function computeLineTotal(quantity, price) {",
      '  if (quantity < 0) throw new ValueError("quantity")',
      "  return quantity * price",
      "}",
    ),
  )
  await initRepository(workspace.root)
  await commitAll(workspace.root, "c1")
  await rm(join(workspace.root, "src/invoice_renderer.ts"))
  await workspace.writeSource(
    "src/invoice_renderer.py",
    lines(
      "class InvoiceRenderer:",
      "    def render(self, invoice):",
      "        return format(invoice)",
      "",
      "",
      "def compute_line_total(quantity, price):",
      "    if quantity < 0:",
      '        raise ValueError("quantity")',
      "    return quantity * price",
    ),
  )
  await commitAll(workspace.root, "c2")
  return () => removeWorktreeTempDirs(workspace.root)
})

describe("aburi diff — a module ported from TypeScript to Python", () => {
  it("reports the TypeScript Symbols removed, which a removal gate stops", async () => {
    const run = await runBin(
      workspace.root,
      ["diff", "HEAD~1..HEAD", "--fail-on", "removed"],
      gitTestEnv(workspace.root),
    )
    expect(run.code, run.stderr).toBe(EXIT.GATE)

    const diff = JSON.parse(
      await readFile(defaultOutput(workspace.root, "diff.json"), "utf8"),
    ) as DiffResult
    expect(changeLines(diff.symbols)).toEqual([
      "added py:src/invoice_renderer.py#InvoiceRenderer",
      "added py:src/invoice_renderer.py#InvoiceRenderer.render",
      "added py:src/invoice_renderer.py#compute_line_total",
      "removed ts:src/invoice_renderer.ts#InvoiceRenderer",
      "removed ts:src/invoice_renderer.ts#InvoiceRenderer.render",
      "removed ts:src/invoice_renderer.ts#computeLineTotal",
    ])
  })
})
