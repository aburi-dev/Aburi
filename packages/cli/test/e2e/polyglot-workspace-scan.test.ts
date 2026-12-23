import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import type { Component, IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { runScan } from "../../src"
import { writeConfig } from "../workspace"

const workspace = useScratchWorkspace("polyglot-workspace-e2e")

const LANGUAGES = ["lang-go", "lang-python", "lang-rust", "lang-typescript"]

/** An npm workspace of one package, with a project of each other language beside it. */
async function writePolyglotWorkspace(languages: readonly string[]): Promise<void> {
  await workspace.writeSources({
    "package.json": ['{ "name": "shop", "private": true, "workspaces": ["web"] }'],
    "web/package.json": ['{ "name": "web" }'],
    "web/src/index.ts": ["export function render() {", "  return 1", "}"],
    "services/api/go.mod": ["module example.com/api", "", "go 1.22"],
    "services/api/serve.go": ["package api", "", "func Serve() int {", "\treturn 1", "}"],
    "crates/core/Cargo.toml": ["[package]", 'name = "core"', 'version = "0.1.0"'],
    "crates/core/src/lib.rs": ["pub fn total() -> i32 {", "    1", "}"],
    "py/worker/pyproject.toml": ["[project]", 'name = "worker"', 'dependencies = ["fastapi"]'],
    "py/worker/worker/__init__.py": ["def run():", "    return 1"],
  })
  for (let index = 0; index < 10; index += 1) {
    await workspace.writeSource(`services/api/f${index}.go`, `package api\n\nvar f${index} = 1\n`)
  }
  await writeConfig(workspace.root, { languages })
}

async function scanned(): Promise<{ ir: IR; report: Awaited<ReturnType<typeof runScan>> }> {
  const report = await runScan({
    cwd: workspace.root,
    outputDir: resolve(workspace.root, ".aburi"),
    format: "json",
  })
  return { ir: JSON.parse(await readFile(report.irPath as string, "utf8")) as IR, report }
}

const described = ({ id, roots, languages, frameworks = [] }: Component): string =>
  `${id} ${roots.join()} ${languages.join()} ${frameworks.join()}`

describe("e2e: projects of other languages beside an npm workspace", () => {
  it("are each a Component holding its own Symbols", async () => {
    await writePolyglotWorkspace(LANGUAGES)

    const { ir, report } = await scanned()

    expect(ir.components.map(described)).toEqual([
      "api services/api go ",
      "core crates/core rs ",
      "web web ts ",
      "worker py/worker py fastapi",
    ])
    expect(ir.workspace.managers).toEqual([
      { tool: "cargo", roots: ["crates/core"] },
      { tool: "go", roots: ["services/api"] },
      { tool: "npm", roots: ["web"] },
      { tool: "python", roots: ["py/worker"] },
    ])
    expect(
      Object.fromEntries(
        ir.symbols
          .filter((symbol) => ["Serve", "total", "render", "run"].includes(symbol.name))
          .map((symbol) => [symbol.name, symbol.component]),
      ),
    ).toEqual({ Serve: "api", total: "core", render: "web", run: "worker" })
    expect(report.unreadLanguages).toEqual([])
  })

  it("are reported unread where no plugin for their language is loaded", async () => {
    await writePolyglotWorkspace(["lang-typescript"])

    const { ir, report } = await scanned()

    expect(ir.components.map(({ id }) => id)).toEqual(["web"])
    expect(report.unreadLanguages).toEqual([{ component: null, language: "go", files: 11 }])
  })
})
