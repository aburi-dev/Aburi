import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { irSchemaViolations, symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { runScan } from "../../src"
import { writeConfig } from "../workspace"

const workspace = useScratchWorkspace("language-drop-patterns-e2e")

const SOURCES: Readonly<Record<string, string>> = {
  "src/index.ts":
    'import { helper } from "./_internal/util"\nexport function main() { return helper() }\n',
  "src/_internal/util.ts": "export function helper() { return 1 }\n",
  "src/__tests__/index.test.ts":
    'import { main } from "../index"\nexport function testMain() { return main() }\n',
  "app/_components/button.ts": "export function Button() { return 1 }\n",
  ".storybook/main.ts": "export function setup() { return 1 }\n",
  "py/_private/mod.py": "def secret():\n    return 1\n",
  "srv/srv.go": "package srv\n\nfunc Run() {}\n",
  "srv/_old/srv.go": "package old\n\nfunc Legacy() {}\n",
  "srv/.cache/srv.go": "package cache\n\nfunc Cached() {}\n",
  "srv/testdata/case.go": "package testdata\n\nfunc Case() {}\n",
  "srv/_skip.go": "package srv\n\nfunc Skipped() {}\n",
}

describe("e2e: aburi scan with lang-go beside other languages", () => {
  it("drops Go's files under `_`, dot and testdata directories, and reads every other language's there", async () => {
    for (const [file, text] of Object.entries(SOURCES)) await workspace.writeSource(file, text)
    await writeConfig(workspace.root, { languages: ["lang-typescript", "lang-python", "lang-go"] })

    const report = await runScan({
      cwd: workspace.root,
      outputDir: resolve(workspace.root, "out"),
      format: "json",
      cacheDirectory: null,
    })
    const ir = JSON.parse(await readFile(report.irPath as string, "utf8")) as IR

    expect(irSchemaViolations(ir)).toEqual([])
    expect(ir.symbols.map((symbol) => symbol.id).sort()).toEqual([
      "go:srv/srv.go#Run",
      "py:py/_private/mod.py#secret",
      "ts:.storybook/main.ts#setup",
      "ts:app/_components/button.ts#Button",
      "ts:src/__tests__/index.test.ts#testMain",
      "ts:src/_internal/util.ts#helper",
      "ts:src/index.ts#main",
    ])
    expect(ir.stats.totalFiles).toBe(7)
    expect(ir.stats.skippedFiles).toBeUndefined()
    expect(symbolNamed({ ir }, "main").calls).toEqual([
      expect.objectContaining({ target: "helper", resolved: "ts:src/_internal/util.ts#helper" }),
    ])
  })
})
