import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { irSchemaViolations, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { runScan } from "../../src"
import { writeConfig } from "../workspace"

const workspace = useScratchWorkspace("rust-workspace-e2e")

const lines = (...text: string[]) => `${text.join("\n")}\n`

async function writeCargoWorkspace(): Promise<void> {
  const files: Record<string, string> = {
    "Cargo.toml": lines("[workspace]", 'members = ["core", "api"]'),
    "core/Cargo.toml": lines("[package]", 'name = "billing-core"', 'version = "0.1.0"'),
    "core/src/lib.rs": lines("pub mod invoices;"),
    "core/src/invoices.rs": lines(
      "pub enum Invoice {",
      "    Draft { amount: u64 },",
      "    Issued(String),",
      "}",
      "",
      "pub fn issue(amount: u64) -> Result<Invoice, String> {",
      "    if amount == 0 {",
      '        return Err("amount".to_string());',
      "    }",
      "    Ok(Invoice::Issued(render(amount)))",
      "}",
      "",
      "fn render(amount: u64) -> String {",
      "    amount.to_string()",
      "}",
      "",
      "pub fn label(invoice: &Invoice) -> &str {",
      "    match invoice {",
      '        Invoice::Draft { .. } => "draft",',
      '        Invoice::Issued(_) => "issued",',
      "    }",
      "}",
    ),
    "api/Cargo.toml": lines(
      "[package]",
      'name = "billing-api"',
      'version = "0.1.0"',
      "",
      "[dependencies]",
      'billing-core = { path = "../core" }',
      'axum = "0.7"',
    ),
    "api/src/main.rs": lines(
      "use billing_core::invoices;",
      "",
      "async fn create_invoice(amount: u64) -> Result<String, String> {",
      "    let invoice = invoices::issue(amount)?;",
      "    Ok(invoices::label(&invoice).to_string())",
      "}",
      "",
      "fn main() {}",
    ),
  }
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  await writeConfig(workspace.root, { languages: ["lang-rust"] })
}

describe("e2e: aburi scan over a Cargo workspace", () => {
  it("records each package as a Component and resolves a call from one into another", async () => {
    await writeCargoWorkspace()

    const report = await runScan({
      cwd: workspace.root,
      outputDir: resolve(workspace.root, "out"),
      format: "json",
    })
    const ir = JSON.parse(await readFile(report.irPath as string, "utf8")) as IR

    expect(irSchemaViolations(ir)).toEqual([])
    expect(report.parseErrorCount).toBe(0)
    expect(ir.workspace.managers).toEqual([{ tool: "cargo", roots: ["api", "core"] }])
    expect(
      ir.components.map((component) => [
        component.id,
        component.name,
        component.roots,
        component.languages,
        component.frameworks,
      ]),
    ).toEqual([
      ["billing-api", "billing-api", ["api"], ["rs"], ["axum"]],
      ["billing-core", "billing-core", ["core"], ["rs"], undefined],
    ])
    const symbolNamed = (name: string) => ir.symbols.find((symbol) => symbol.name === name)
    expect(symbolNamed("create_invoice")?.calls).toEqual([
      expect.objectContaining({
        target: "invoices.issue",
        resolved: "rs:core/src/invoices.rs#issue",
      }),
      expect.objectContaining({ target: "invoices.label.to_string", resolved: null }),
      expect.objectContaining({
        target: "invoices.label",
        resolved: "rs:core/src/invoices.rs#label",
      }),
    ])
    expect(symbolNamed("issue")?.calls).toContainEqual(
      expect.objectContaining({ target: "render", resolved: "rs:core/src/invoices.rs#render" }),
    )
    expect(
      ["Invoice", "label", "create_invoice"].map((name) => [name, symbolNamed(name)?.extKind]),
    ).toEqual([
      ["Invoice", "fp:adt:sum"],
      ["label", "fp:match:exhaustive"],
      ["create_invoice", "fp:effect:future"],
    ])
    expect(symbolNamed("create_invoice")?.component).not.toBe(symbolNamed("issue")?.component)
  })
})
