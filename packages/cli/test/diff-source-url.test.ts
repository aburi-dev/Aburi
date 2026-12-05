import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  commitAll,
  fp,
  git,
  initRepository,
  symbolAt,
  useScratchWorkspace,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { DIFF_MD_FILENAME, EXIT, runDiff } from "../src"
import { documentWith } from "./ir-documents"
import { runCliIn } from "./run-cli"
import { defaultOutput, writeDiffWorkspace, writeFileAt, writeIRs } from "./workspace"

const workspace = useScratchWorkspace("diff-source-url")

const TEMPLATE = "https://example.test/blob/{commit}/{path}#L{line}"

const TOTAL = symbolAt("src/total.ts", "total", 3, { fingerprint: fp("total") })
const BASE = documentWith({ symbols: [TOTAL] })
const HEAD = documentWith({
  symbols: [{ ...TOTAL, fingerprint: { ...fp("total"), logic: "zzz000000000" } }],
})

async function diffFiles(...flags: string[]) {
  const paths = await writeIRs(workspace.root, BASE, HEAD)
  return runCliIn(workspace.root, ["diff", "--base", paths.base, "--head", paths.head, ...flags])
}

describe("aburi diff --source-url", () => {
  it("links each location to its own side's commit", async () => {
    const root = workspace.root
    await initRepository(root)
    await writeDiffWorkspace(root, {
      "src/a.ts":
        "export function gone(): number {\n  return 1\n}\n\nexport function kept(n: number): number {\n  return n\n}\n",
    })
    await commitAll(root, "base")
    await writeFileAt(
      root,
      "src/a.ts",
      'export function kept(n: number): number {\n  if (n < 0) throw new Error("negative")\n  return n\n}\n',
    )
    await commitAll(root, "head")
    const [base, head] = (await git(["rev-parse", "HEAD~1", "HEAD"], root)).trim().split("\n")
    const outputDir = resolve(root, "out")

    await runDiff({
      cwd: root,
      refSpec: "HEAD~1..HEAD",
      outputDir,
      sourceUrl: TEMPLATE,
      warn: () => undefined,
    })

    const md = await readFile(resolve(outputDir, DIFF_MD_FILENAME), "utf8")
    expect(md).toContain(
      `**File**: [\`src/a.ts:1\`](https://example.test/blob/${head}/src/a.ts#L1)\n`,
    )
    expect(md).toContain(
      `**File**: [\`src/a.ts:1\`](https://example.test/blob/${base}/src/a.ts#L1) (base)\n`,
    )
  })

  it("links the locations of two IR files with a template that names no commit", async () => {
    const run = await diffFiles("--source-url", "https://example.test/blob/main/{path}#L{line}")
    expect(run.code).toBe(EXIT.SUCCESS)
    const md = await readFile(defaultOutput(workspace.root, DIFF_MD_FILENAME), "utf8")
    expect(md).toContain(
      "**File**: [`src/total.ts:3`](https://example.test/blob/main/src/total.ts#L3)",
    )
  })

  it("is exit 2 on a {commit} beside two IR files, which name none, and writes nothing", async () => {
    const run = await diffFiles("--source-url", TEMPLATE)
    expect(run).toEqual({
      code: EXIT.INPUT_ERROR,
      stdout: "",
      stderr: expect.stringContaining(
        "--source-url names {commit}, and IR files compared with --base and --head name no commit",
      ),
    })
    expect(existsSync(defaultOutput(workspace.root))).toBe(false)
  })

  it.each([
    [
      "a placeholder it does not fill",
      "https://example.test/blob/{sha}/{path}#L{line}",
      "--source-url names {sha}, which is no placeholder: it takes {commit}, {path} and {line}",
    ],
    [
      "no {path}",
      "https://example.test/blob/{commit}",
      '--source-url must name {path}, or every location would link to one page (got "https://example.test/blob/{commit}")',
    ],
  ])("is exit 2 on a template with %s", async (_, template, reason) => {
    const run = await diffFiles("--source-url", template)
    expect(run.code).toBe(EXIT.INPUT_ERROR)
    expect(run.stderr).toContain(reason)
  })
})
