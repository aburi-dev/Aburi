import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { headings, sectionOf, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { DIFF_MD_FILENAME, EXIT, runDiff, runExplain, runScan, WORKSPACE_MD_FILENAME } from "../src"
import { documentWith, symbolFor } from "./ir-documents"
import { capturedLog } from "./run-cli"
import { writeStubRepository, writeStubWorkspace } from "./stub-language"
import {
  defaultOutput,
  TYPESCRIPT,
  writeConfig,
  writeFileAt,
  writeIRs,
  writePackageJson,
} from "./workspace"

const workspace = useScratchWorkspace("output-markdown-config")
const logged = capturedLog()

async function configured(output: Record<string, boolean>): Promise<void> {
  await writeConfig(workspace.root, { ...TYPESCRIPT, output })
}

describe("output.mermaid", () => {
  const HEADING = "## Component dependencies"
  const LISTED = "- `web` → `shared` (via `import`)"

  async function dependencies(output: Record<string, boolean>): Promise<string[]> {
    await writeFileAt(workspace.root, "pnpm-workspace.yaml", "packages:\n  - 'pkgs/*'\n")
    await writePackageJson(workspace.root, { name: "root", private: true })
    await writePackageJson(resolve(workspace.root, "pkgs/web"), { name: "web" })
    await writeFileAt(workspace.root, "pkgs/web/src/index.ts", 'export { format } from "shared"\n')
    await writePackageJson(resolve(workspace.root, "pkgs/shared"), { name: "shared" })
    await writeFileAt(workspace.root, "pkgs/shared/src/index.ts", "export const format = String\n")
    await configured(output)
    await runScan({ cwd: workspace.root, format: "md" })
    const page = await readFile(defaultOutput(workspace.root, WORKSPACE_MD_FILENAME), "utf8")
    return sectionOf(page, HEADING)
  }

  it.each([
    ["absent", {}],
    ["true", { mermaid: true }],
  ])("%s draws the Component graph in workspace.md, above the list of edges", async (_, output) => {
    const section = await dependencies(output)
    expect(section).toContain("```mermaid")
    expect(section).toContain(LISTED)
  })

  it("false lists the Component dependencies without a graph", async () => {
    expect(await dependencies({ mermaid: false })).toEqual([HEADING, "", LISTED, ""])
  })
})

describe("output.emoji", () => {
  async function report(output: Record<string, boolean>): Promise<string> {
    await configured(output)
    const { base, head } = await writeIRs(
      workspace.root,
      documentWith({ symbols: [symbolFor("ts:src/a.ts#gone")] }),
      documentWith({ symbols: [symbolFor("ts:src/a.ts#added")] }),
    )
    await runDiff({ cwd: workspace.root, base, head, format: "md", warn: () => {} })
    return readFile(defaultOutput(workspace.root, DIFF_MD_FILENAME), "utf8")
  }

  const WITH_EMOJI = ["## 🧵 Slice View", "## ➕ Added", "## ➖ Removed"]

  it.each([
    ["absent, opens each heading of diff.md with its emoji", {}, WITH_EMOJI],
    ["true, opens each heading of diff.md with its emoji", { emoji: true }, WITH_EMOJI],
    [
      "false, writes each heading of diff.md in words",
      { emoji: false },
      ["## Slice View", "## Added", "## Removed"],
    ],
  ])("%s", async (_, output, expected) => {
    expect(headings(await report(output))).toEqual(expected)
  })
})

describe("output.format md", () => {
  const MARKDOWN_ONLY = { output: { format: "md" } }

  it("still diffs two revisions, whose scans keep the IR they compare", async () => {
    await writeStubRepository(
      workspace.root,
      { base: ["old.stub", "kept.stub"], head: ["new.stub", "kept.stub"] },
      MARKDOWN_ONLY,
    )

    const report = await runDiff({ cwd: workspace.root, log: logged.write, refSpec: "main..HEAD" })

    expect(report.exitCode).toBe(EXIT.SUCCESS)
    const md = await readFile(defaultOutput(workspace.root, DIFF_MD_FILENAME), "utf8")
    expect(sectionOf(md, "## ➕ Added").join("\n")).toContain("new_stub")
    expect(sectionOf(md, "## ➖ Removed").join("\n")).toContain("old_stub")
  })

  it("lets aburi explain answer from the scan it runs", async () => {
    await writeStubWorkspace(workspace.root, ["ok.stub"], MARKDOWN_ONLY)

    const outcome = await runExplain({
      cwd: workspace.root,
      log: logged.write,
      argument: "ok_stub",
    })

    expect(outcome).toMatchObject({ kind: "single", exitCode: EXIT.SUCCESS })
  })

  it("names the format behind the missing IR when aburi explain --no-rescan finds none", async () => {
    await writeStubWorkspace(workspace.root, ["ok.stub"], MARKDOWN_ONLY)
    await runScan({ cwd: workspace.root, log: logged.write })

    await expect(
      runExplain({ cwd: workspace.root, log: logged.write, argument: "ok_stub", noRescan: true }),
    ).rejects.toThrow(
      'and --no-rescan was set. The config\'s output.format "md" keeps `aburi scan` from writing one: run `aburi scan --format both`, or pass --ir <path>.',
    )
  })
})
