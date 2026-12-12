import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { EXIT } from "../src"
import { documentWith } from "./ir-documents"
import { runCliIn } from "./run-cli"
import {
  listArtefacts,
  TYPESCRIPT,
  writeConfig,
  writeIRs,
  writeTypeScriptWorkspace,
} from "./workspace"

const workspace = useScratchWorkspace("format-flags")

beforeEach(async () => {
  await writeTypeScriptWorkspace(workspace.root, "format-flags")
})

async function scan(
  ...flags: string[]
): Promise<{ code: number; stderr: string; wrote: string[] | null }> {
  const out = resolve(workspace.root, "out")
  const { code, stderr } = await runCliIn(workspace.root, ["scan", "--output-dir", out, ...flags])
  if (!existsSync(out)) return { code, stderr, wrote: null }
  return { code, stderr, wrote: await listArtefacts(out) }
}

const IR = ["aburi.ir.json"]
const MARKDOWN = ["components", "components/format-flags.md", "workspace.md"]
const BOTH = [...IR, ...MARKDOWN].sort()
const CALLERS = ["components/notes.md", "notes.md"]

describe("scan format flags", () => {
  it.each([
    [[], BOTH],
    [["--format", "both"], BOTH],
    [["--format", "json"], IR],
    [["--format", "md"], MARKDOWN],
    [["--no-md"], IR],
    [["--no-json"], MARKDOWN],
    [["--format", "json", "--no-md"], IR],
    [["--format", "md", "--no-json"], MARKDOWN],
  ])("%j writes %j", async (flags, expected) => {
    const { code, wrote } = await scan(...flags)
    expect(code).toBe(EXIT.SUCCESS)
    expect(wrote).toEqual(expected)
  })

  it.each([
    [["--format", "json"], IR],
    [["--format", "md"], MARKDOWN],
  ])(
    "%j after a scan that wrote both leaves %j beside the caller's own files",
    async (flags, expected) => {
      expect((await scan()).wrote).toEqual(BOTH)
      for (const file of CALLERS) await workspace.writeSource(`out/${file}`, "# Notes\n")

      const { code, wrote } = await scan(...flags)

      expect(code).toBe(EXIT.SUCCESS)
      expect(wrote).toEqual([...new Set([...expected, "components", ...CALLERS])].sort())
    },
  )

  it.each([
    [["--no-md", "--no-json"], "--no-md and --no-json leave scan nothing to write"],
    [["--format", "md", "--no-md"], "--format md and --no-md contradict each other: drop one"],
    [
      ["--format", "json", "--no-json"],
      "--format json and --no-json contradict each other: drop one",
    ],
    [["--format", "both", "--no-md"], "--format both and --no-md contradict each other: drop one"],
    [
      ["--format", "both", "--no-json"],
      "--format both and --no-json contradict each other: drop one",
    ],
    [
      ["--format", "json", "--no-md", "--no-json"],
      "--format json and --no-json contradict each other: drop one",
    ],
    [
      ["--format", "both", "--no-md", "--no-json"],
      "--format both contradicts both --no-md and --no-json: drop --format both, or both of them",
    ],
  ])("%j is refused with exit 2 and creates no output directory", async (flags, message) => {
    const { code, stderr, wrote } = await scan(...flags)
    expect(code).toBe(EXIT.INPUT_ERROR)
    expect(stderr).toBe(`${message}\n`)
    expect(wrote).toBeNull()
  })
})

describe("output.format in the config", () => {
  const configured = (format: string) =>
    writeConfig(workspace.root, { ...TYPESCRIPT, output: { format } })

  it.each([
    ["json", [], IR],
    ["md", [], MARKDOWN],
    ["both", [], BOTH],
    ["json", ["--format", "both"], BOTH],
    ["md", ["--format", "json"], IR],
    ["json", ["--no-json"], MARKDOWN],
    ["md", ["--no-md"], IR],
  ])("%j under scan %j writes %j", async (format, flags, expected) => {
    await configured(format)

    const { code, wrote } = await scan(...flags)

    expect(code).toBe(EXIT.SUCCESS)
    expect(wrote).toEqual(expected)
  })

  it.each([
    ["json", [], ["diff.json"]],
    ["md", [], ["diff.md"]],
    ["md", ["--format", "both"], ["diff.json", "diff.md"]],
    ["both", ["--format", "json"], ["diff.json"]],
  ])("%j under diff %j writes %j", async (format, flags, expected) => {
    await configured(format)
    const empty = documentWith({ symbols: [] })
    const { base, head } = await writeIRs(workspace.root, empty, empty)
    const out = resolve(workspace.root, "out")

    const { code } = await runCliIn(workspace.root, [
      "diff",
      "--base",
      base,
      "--head",
      head,
      "--output-dir",
      out,
      ...flags,
    ])

    expect(code).toBe(EXIT.SUCCESS)
    expect(await listArtefacts(out)).toEqual(expected)
  })
})
