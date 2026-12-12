import { readFile } from "node:fs/promises"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { DIFF_JSON_FILENAME, EXIT, IR_JSON_FILENAME } from "../src"
import { documentWith } from "./ir-documents"
import { runCliIn } from "./run-cli"
import {
  defaultOutput,
  TYPESCRIPT,
  writeConfig,
  writeIRs,
  writeTypeScriptWorkspace,
} from "./workspace"

const workspace = useScratchWorkspace("compact-output")

type Configured = { compact?: boolean }

async function configured(output: Configured): Promise<void> {
  await writeConfig(workspace.root, { ...TYPESCRIPT, output })
}

async function scanned(flags: readonly string[], output: Configured): Promise<string> {
  await writeTypeScriptWorkspace(workspace.root, "compact-fixture")
  await configured(output)
  const { code } = await runCliIn(workspace.root, ["scan", "--format", "json", ...flags])
  expect(code).toBe(EXIT.SUCCESS)
  return readFile(defaultOutput(workspace.root, IR_JSON_FILENAME), "utf8")
}

async function diffed(flags: readonly string[], output: Configured): Promise<string> {
  await configured(output)
  const empty = documentWith({ symbols: [] })
  const { base, head } = await writeIRs(workspace.root, empty, empty)
  const { code } = await runCliIn(workspace.root, [
    "diff",
    "--base",
    base,
    "--head",
    head,
    "--format",
    "json",
    ...flags,
  ])
  expect(code).toBe(EXIT.SUCCESS)
  return readFile(defaultOutput(workspace.root, DIFF_JSON_FILENAME), "utf8")
}

describe.each([
  ["aburi scan", "the IR", scanned],
  ["aburi diff", "diff.json", diffed],
])("%s", (_, artefact, written) => {
  it.each<[string, string[], Configured]>([
    ["under --compact", ["--compact"], {}],
    ["under output.compact", [], { compact: true }],
    ["under --compact over output.compact false", ["--compact"], { compact: false }],
  ])(`writes ${artefact} on one line %s`, async (_, flags, output) => {
    const text = await written(flags, output)

    expect(text).not.toContain("\n")
    expect(JSON.parse(text)).toBeTypeOf("object")
  })

  it.each<[string, string[], Configured]>([
    ["without either", [], {}],
    ["under output.compact false", [], { compact: false }],
    ["under --no-compact over output.compact", ["--no-compact"], { compact: true }],
  ])(`writes ${artefact} indented by two spaces %s`, async (_, flags, output) => {
    expect(await written(flags, output)).toMatch(/^\{\n {2}"/)
  })
})
