import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { irSchemaViolations, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { runScan } from "../../src"
import { writeConfig } from "../workspace"

const workspace = useScratchWorkspace("go-workspace-e2e")

const lines = (...text: string[]) => `${text.join("\n")}\n`

async function writeGoWorkspace(): Promise<void> {
  const files: Record<string, string> = {
    "go.work": lines("go 1.22", "", "use (", "\t./core", "\t./api", ")"),
    "core/go.mod": lines("module example.com/billing-core", "", "go 1.22"),
    "core/invoices/issue.go": lines(
      "package invoices",
      "",
      'import "errors"',
      "",
      "func Issue(amount int) (string, error) {",
      "\tif amount <= 0 {",
      '\t\treturn "", errors.New("amount")',
      "\t}",
      "\treturn render(amount), nil",
      "}",
    ),
    "core/invoices/render.go": lines(
      "package invoices",
      "",
      'import "strconv"',
      "",
      "func render(amount int) string {",
      "\treturn strconv.Itoa(amount)",
      "}",
    ),
    "api/go.mod": lines(
      "module example.com/billing-api",
      "",
      "go 1.22",
      "",
      "require (",
      "\texample.com/billing-core v0.0.0",
      "\tgithub.com/gin-gonic/gin v1.10.0",
      ")",
    ),
    "api/routes/create.go": lines(
      "package routes",
      "",
      'import "example.com/billing-core/invoices"',
      "",
      "func CreateInvoice(amount int) (string, error) {",
      "\treturn invoices.Issue(amount)",
      "}",
    ),
  }
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  await writeConfig(workspace.root, { languages: ["lang-go"] })
}

describe("e2e: aburi scan over a go.work workspace", () => {
  it("records each module as a Component and resolves a call from one into another", async () => {
    await writeGoWorkspace()

    const report = await runScan({
      cwd: workspace.root,
      outputDir: resolve(workspace.root, "out"),
      format: "json",
    })
    const ir = JSON.parse(await readFile(report.irPath as string, "utf8")) as IR

    expect(irSchemaViolations(ir)).toEqual([])
    expect(report.parseErrorCount).toBe(0)
    expect(ir.workspace.managers).toEqual([{ tool: "go", roots: ["api", "core"] }])
    expect(
      ir.components.map((component) => [
        component.id,
        component.name,
        component.roots,
        component.languages,
        component.frameworks,
      ]),
    ).toEqual([
      ["billing-api", "example.com/billing-api", ["api"], ["go"], ["gin"]],
      ["billing-core", "example.com/billing-core", ["core"], ["go"], undefined],
    ])
    const symbolNamed = (name: string) => ir.symbols.find((symbol) => symbol.name === name)
    expect(symbolNamed("CreateInvoice")?.calls).toEqual([
      expect.objectContaining({
        target: "invoices.Issue",
        resolved: "go:core/invoices/issue.go#Issue",
      }),
    ])
    expect(symbolNamed("Issue")?.calls).toContainEqual(
      expect.objectContaining({ target: "render", resolved: "go:core/invoices/render.go#render" }),
    )
    expect(symbolNamed("CreateInvoice")?.component).not.toBe(symbolNamed("Issue")?.component)
  })
})
