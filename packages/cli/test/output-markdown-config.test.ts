import { readFile } from "node:fs/promises"
import { headings, sectionOf, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { DIFF_MD_FILENAME, runDiff, runScan, WORKSPACE_MD_FILENAME } from "../src"
import { documentWith, symbolFor } from "./ir-documents"
import { defaultOutput, TYPESCRIPT, writeConfig, writeIRs, writeMonorepo } from "./workspace"

const workspace = useScratchWorkspace("output-markdown-config")

async function configured(output: Record<string, boolean>): Promise<void> {
  await writeConfig(workspace.root, { ...TYPESCRIPT, output })
}

describe("output.mermaid", () => {
  const HEADING = "## Component dependencies"

  async function dependencies(output: Record<string, boolean>): Promise<string[]> {
    await writeMonorepo(workspace.root)
    await configured(output)
    await runScan({ cwd: workspace.root, format: "md" })
    const page = await readFile(defaultOutput(workspace.root, WORKSPACE_MD_FILENAME), "utf8")
    return sectionOf(page, HEADING)
  }

  it.each([
    ["absent", {}],
    ["true", { mermaid: true }],
  ])("%s draws the Component graph in workspace.md", async (_, output) => {
    expect(await dependencies(output)).toContain("```mermaid")
  })

  it("false lists the Component dependencies without a graph", async () => {
    expect(await dependencies({ mermaid: false })).toEqual([
      HEADING,
      "",
      "_No Component edges recorded._",
      "",
    ])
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
