import { readFile } from "node:fs/promises"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { DIFF_JSON_FILENAME, IR_JSON_FILENAME, runDiff, runScan } from "../src"
import { documentWith } from "./ir-documents"
import { defaultOutput, writeIRs, writeTypeScriptWorkspace } from "./workspace"

const workspace = useScratchWorkspace("compact-output")

async function scanned(compact: boolean): Promise<string> {
  await writeTypeScriptWorkspace(workspace.root, "compact-fixture")
  await runScan({ cwd: workspace.root, format: "json", compact })
  return readFile(defaultOutput(workspace.root, IR_JSON_FILENAME), "utf8")
}

async function diffed(compact: boolean): Promise<string> {
  const empty = documentWith({ symbols: [] })
  const { base, head } = await writeIRs(workspace.root, empty, empty)
  await runDiff({ cwd: workspace.root, base, head, format: "json", compact })
  return readFile(defaultOutput(workspace.root, DIFF_JSON_FILENAME), "utf8")
}

describe.each([
  ["aburi scan", "the IR", scanned],
  ["aburi diff", "diff.json", diffed],
])("%s", (_, artefact, written) => {
  it(`writes ${artefact} on one line under --compact`, async () => {
    const text = await written(true)

    expect(text).not.toContain("\n")
    expect(JSON.parse(text)).toBeTypeOf("object")
  })

  it(`writes ${artefact} indented by two spaces without it`, async () => {
    expect(await written(false)).toMatch(/^\{\n {2}"/)
  })
})
