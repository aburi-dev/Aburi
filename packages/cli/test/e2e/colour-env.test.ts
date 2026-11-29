import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { commitAll, gitTestEnv, initRepository, useScratchWorkspace } from "@aburi/test-support"
import { afterEach, describe, expect, it } from "vitest"
import { STUB_PLUGIN, writeStubWorkspace } from "../stub-language"
import { writeFileAt } from "../workspace"
import { removeWorktreeTempDirs, runBin, useBuiltBin } from "./bin"

const workspace = useScratchWorkspace("colour-env")

useBuiltBin()

afterEach(async () => {
  await removeWorktreeTempDirs(workspace.root)
})

const NODE_WARNING = /\(node:\d+\)|--trace-warnings/

/**
 * The stub language, which checks colour as it loads, as a plugin's own logger would, in every
 * thread that loads it, and starts a process there that appends to `record` the two variables it
 * reads.
 */
function colourCheckingPlugin(record: string): string {
  return `const { styleText } = await import("node:util")
styleText("yellow", "", { stream: process.stderr })
const { execFileSync } = await import("node:child_process")
const { appendFileSync } = await import("node:fs")
appendFileSync(
  ${JSON.stringify(record)},
  execFileSync(
    process.execPath,
    ["-p", "JSON.stringify([process.env.NO_COLOR ?? null, process.env.NODE_DISABLE_COLORS ?? null])"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ),
)
${STUB_PLUGIN}`
}

const SCAN = ["scan", "--concurrency", "2", "--output-dir", "out"]
const DIFF = ["diff", "HEAD~1..HEAD", "--output-dir", "out"]
const SILENCERS = ["NO_COLOR", "NODE_DISABLE_COLORS"]

describe("FORCE_COLOR beside NO_COLOR or NODE_DISABLE_COLORS", () => {
  it.each([
    ["a scan on parser workers", ["NO_COLOR"], SCAN],
    ["a scan on parser workers", ["NODE_DISABLE_COLORS"], SCAN],
    ["a ref diff, whose base scans on a worker", SILENCERS, DIFF],
  ])(
    "colours %s beside %s, puts none of Node's warnings on stderr and leaves the variables to the processes a plugin starts",
    async (_, set, argv) => {
      const record = resolve(workspace.root, "seen.jsonl")
      await writeStubWorkspace(workspace.root, ["ok.stub"])
      await writeFileAt(workspace.root, "lang-stub.mjs", colourCheckingPlugin(record))
      await initRepository(workspace.root)
      await commitAll(workspace.root, "base")
      await writeFileAt(workspace.root, "warn.stub", "warn.stub")
      await commitAll(workspace.root, "head")

      const run = await runBin(
        workspace.root,
        argv,
        gitTestEnv(workspace.root, {
          FORCE_COLOR: "1",
          ...Object.fromEntries(set.map((name) => [name, "1"])),
        }),
      )

      expect(run.stderr).not.toMatch(NODE_WARNING)
      expect(run.stderr).toContain("\u001b[33m⚠")
      const seen = (await readFile(record, "utf8")).trimEnd().split("\n")
      expect(seen.length).toBeGreaterThan(1)
      expect(new Set(seen)).toEqual(
        new Set([JSON.stringify(SILENCERS.map((name) => (set.includes(name) ? "1" : null)))]),
      )
    },
  )

  it("leaves stderr empty for --version", async () => {
    const run = await runBin(
      workspace.root,
      ["--version"],
      gitTestEnv(workspace.root, { FORCE_COLOR: "1", NO_COLOR: "1" }),
    )

    expect([run.code, run.stderr]).toEqual([0, ""])
  })
})
