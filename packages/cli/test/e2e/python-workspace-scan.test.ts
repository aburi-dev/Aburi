import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { irSchemaViolations, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { runScan } from "../../src"
import { writeConfig } from "../workspace"

const workspace = useScratchWorkspace("python-workspace-e2e")

const lines = (...text: string[]) => `${text.join("\n")}\n`

async function writePolyglotWorkspace(): Promise<void> {
  const files: Record<string, string> = {
    "pyproject.toml": lines("[tool.uv.workspace]", 'members = ["packages/*"]'),
    "packages/core/pyproject.toml": lines("[project]", 'name = "billing-core"'),
    "packages/core/src/billing_core/__init__.py": lines(
      "from .invoices import issue",
      '__all__ = ["issue"]',
    ),
    "packages/core/src/billing_core/invoices.py": lines(
      "def issue(amount: int) -> str:",
      "    if amount <= 0:",
      "        raise ValueError(amount)",
      "    return render(amount)",
      "",
      "def render(amount):",
      '    return f"{amount}"',
    ),
    "packages/api/pyproject.toml": lines("[project]", 'name = "billing-api"'),
    "packages/api/src/billing_api/__init__.py": "",
    "packages/api/src/billing_api/routes.py": lines(
      "from billing_core import issue",
      "",
      "def create_invoice(body: dict) -> str:",
      '    return issue(body["amount"])',
    ),
  }
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  await writeConfig(workspace.root, { languages: ["lang-python"] })
}

describe("e2e: aburi scan over a uv workspace", () => {
  it("records each member as a Component and resolves a call from one into another", async () => {
    await writePolyglotWorkspace()

    const report = await runScan({
      cwd: workspace.root,
      outputDir: resolve(workspace.root, "out"),
      format: "json",
    })
    const ir = JSON.parse(await readFile(report.irPath as string, "utf8")) as IR

    expect(irSchemaViolations(ir)).toEqual([])
    expect(report.parseErrorCount).toBe(0)
    expect(ir.workspace.managers).toEqual([
      { tool: "uv", roots: ["packages/api", "packages/core"] },
    ])
    expect(
      ir.components.map((component) => [component.name, component.roots, component.languages]),
    ).toEqual([
      ["billing-api", ["packages/api"], ["py"]],
      ["billing-core", ["packages/core"], ["py"]],
    ])
    const route = ir.symbols.find((symbol) => symbol.name === "create_invoice")
    expect(route?.calls).toEqual([
      expect.objectContaining({
        target: "issue",
        resolved: "py:packages/core/src/billing_core/invoices.py#issue",
      }),
    ])
    expect(route?.component).not.toBe(
      ir.symbols.find((symbol) => symbol.name === "issue")?.component,
    )
  })
})
