import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it, vi } from "vitest"
import { CACHE_DIRNAME, IR_JSON_FILENAME, runScan } from "../src"
import { defaultOutput, writeFileAt, writeTypeScriptWorkspace } from "./workspace"

const REFUSAL = "EACCES: permission denied, open '/plugins/rules.mjs'"

vi.mock("../src/code-identity", () => ({
  codeIdentity: () => Promise.reject(Object.assign(new Error(REFUSAL), { code: "EACCES" })),
}))

const workspace = useScratchWorkspace("scan-without-code-identity")

async function scanned(cacheDirectory?: null): Promise<{ ir: string; said: string[] }> {
  const said: string[] = []
  await runScan({
    cwd: workspace.root,
    format: "json",
    concurrency: 1,
    ...(cacheDirectory === undefined ? {} : { cacheDirectory }),
    log: (line) => said.push(line),
  })
  return { ir: await readFile(defaultOutput(workspace.root, IR_JSON_FILENAME), "utf8"), said }
}

describe("aburi scan, when the code that extracts cannot be read to identify it", () => {
  it("warns that the extraction cache is not used, and writes what a scan without it writes", async () => {
    await writeTypeScriptWorkspace(workspace.root, "unidentified")
    await writeFileAt(
      workspace.root,
      "src/total.ts",
      "export function total(): number { return 1 }\n",
    )
    const without = await scanned(null)

    const run = await scanned()

    expect(run.ir).toBe(without.ir)
    expect(run.said).toEqual([
      `warn: The extraction cache at ${defaultOutput(workspace.root, CACHE_DIRNAME, "extraction")} is not used: the code that extracts could not be read to identify it (${REFUSAL}), so every file is extracted.\n`,
    ])
    expect(existsSync(defaultOutput(workspace.root, CACHE_DIRNAME))).toBe(false)
  })
})
