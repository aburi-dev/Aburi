import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { componentLine, irSchemaViolations, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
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

/** The scan's report, and its IR once the schema takes it. */
async function scanned(): Promise<{ ir: IR; report: Awaited<ReturnType<typeof runScan>> }> {
  const report = await runScan({
    cwd: workspace.root,
    outputDir: resolve(workspace.root, ".aburi"),
    format: "json",
  })
  const ir = JSON.parse(await readFile(report.irPath as string, "utf8")) as IR
  expect(irSchemaViolations(ir)).toEqual([])
  return { ir, report }
}

describe("e2e: projects of other languages beside an npm workspace", () => {
  it("are each a Component holding its own Symbols", async () => {
    await writePolyglotWorkspace(LANGUAGES)

    const { ir, report } = await scanned()

    expect(ir.components.map(componentLine)).toEqual([
      "api services/api go",
      "core crates/core rs",
      "web web ts",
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

describe("e2e: a Python project at the root beside a server that declares no framework", () => {
  it("leaves the server's files to the plugins the config names", async () => {
    await workspace.writeSources({
      "package.json": ['{ "name": "shop" }'],
      "pyproject.toml": ["[project]", 'name = "shop"', 'dependencies = ["fastapi"]'],
      "shop/__init__.py": ["def run():", "    return 1"],
      "server.ts": [
        'import express from "express"',
        "const app = express()",
        'app.get("/a", (_req, res) => { res.json([]) })',
      ],
    })
    await writeConfig(workspace.root, {
      languages: ["lang-python", "lang-typescript"],
      frameworks: ["framework-express"],
    })

    const { ir } = await scanned()

    expect(ir.components.map(({ frameworks }) => frameworks)).toEqual([["fastapi"]])
    expect(ir.symbols.flatMap(({ routes = [] }) => routes.map(({ path }) => path))).toEqual(["/a"])
  })
})

describe("e2e: a project below an application at the root that declares no workspace", () => {
  it.each<[string, Record<string, string[]>, string]>([
    [
      "Go module",
      {
        "services/api/go.mod": ["module example.com/api", "", "go 1.22"],
        "services/api/serve.go": ["package api", "", "func serve() int {", "\treturn 1", "}"],
      },
      "api services/api go",
    ],
    [
      "Cargo package",
      {
        "services/api/Cargo.toml": ["[package]", 'name = "api"', 'version = "0.1.0"'],
        "services/api/src/lib.rs": ["pub fn serve() -> i32 {", "    1", "}"],
      },
      "api services/api rs",
    ],
    [
      "Python project",
      {
        "services/api/pyproject.toml": ["[project]", 'name = "api"'],
        "services/api/api/__init__.py": ["def serve():", "    return 1"],
      },
      "api services/api py",
    ],
  ])("is a Component beside the application's, for a %s", async (_, project, line) => {
    await workspace.writeSources({
      "package.json": ['{ "name": "shop" }'],
      "src/index.ts": ["export function render() {", "  return 1", "}"],
      ...project,
    })
    await writeConfig(workspace.root, { languages: LANGUAGES })

    const { ir } = await scanned()

    expect(ir.components.map(componentLine)).toEqual([line, "shop . ts"])
    expect(ir.symbols.map(({ name, component }) => `${name} ${component}`).sort()).toEqual([
      "render shop",
      "serve api",
    ])
  })
})
