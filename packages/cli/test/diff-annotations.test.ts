import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  annotationsSchemaViolations,
  commitAll,
  fp,
  git,
  initRepository,
  symbolAt,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { DiffAnnotations } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { ANNOTATIONS_JSON_FILENAME, EXIT, runDiff } from "../src"
import { diffDocuments, documentWith } from "./ir-documents"
import { runCliIn } from "./run-cli"
import { defaultOutput, writeDiffWorkspace, writeFileAt, writeIRs } from "./workspace"

const workspace = useScratchWorkspace("diff-annotations")

const TOTAL = symbolAt("src/total.ts", "total", 3, { fingerprint: fp("total") })
const BASE = documentWith({ symbols: [TOTAL] })
const HEAD = documentWith({
  symbols: [{ ...TOTAL, fingerprint: { ...fp("total"), logic: "zzz000000000" } }],
})

async function readAnnotations(path: string): Promise<DiffAnnotations> {
  return JSON.parse(await readFile(path, "utf8")) as DiffAnnotations
}

describe("aburi diff --annotations", () => {
  /** A repository whose last commit adds a guard to `kept` and removes `gone` above it. */
  async function twoCommits(root: string): Promise<{ base: string; head: string }> {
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
    const [base = "", head = ""] = (await git(["rev-parse", "HEAD~1", "HEAD"], root))
      .trim()
      .split("\n")
    return { base, head }
  }

  it("writes each side's commit, the change at the head's lines and the removal at the base's", async () => {
    const root = workspace.root
    const commits = await twoCommits(root)
    const outputDir = resolve(root, "out")

    const report = await runDiff({
      cwd: root,
      refSpec: "HEAD~1..HEAD",
      outputDir,
      annotations: true,
      warn: () => undefined,
    })

    expect(report.annotationsPath).toBe(resolve(outputDir, ANNOTATIONS_JSON_FILENAME))
    const document = await readAnnotations(report.annotationsPath ?? "")
    expect(annotationsSchemaViolations(document)).toEqual([])
    expect([document.base, document.head]).toEqual([
      { ref: "HEAD~1", commit: commits.base },
      { ref: "HEAD", commit: commits.head },
    ])
    expect(
      document.annotations.map(({ section, side, title, file, startLine }) => ({
        section,
        side,
        title,
        at: `${file}:${startLine}`,
      })),
    ).toEqual([
      { section: "api", side: "head", title: "kept (function)", at: "src/a.ts:1" },
      { section: "removed", side: "base", title: "gone (function)", at: "src/a.ts:1" },
    ])
  })

  it.each([
    ["the default format", {}],
    ["--format json, which writes no diff.md", { format: "json" as const }],
    ["--filter removed, which lists no changed Symbol in diff.md", { filter: "removed" }],
  ])("writes annotations.json under %s, naming no commit for two IR files", async (_, options) => {
    const { report } = await diffDocuments(workspace.root, BASE, HEAD, {
      ...options,
      annotations: true,
    })
    const document = await readAnnotations(report.annotationsPath ?? "")
    expect([document.base.commit, document.head.commit]).toEqual([undefined, undefined])
    expect(document.annotations.map(({ symbol }) => symbol)).toEqual([TOTAL.id])
  })

  it("removes the annotations.json an earlier run wrote when this one is not asked for it", async () => {
    await diffDocuments(workspace.root, BASE, HEAD, { annotations: true })
    const path = defaultOutput(workspace.root, ANNOTATIONS_JSON_FILENAME)
    expect(existsSync(path)).toBe(true)

    const { report } = await diffDocuments(workspace.root, BASE, HEAD)

    expect(report.annotationsPath).toBeNull()
    expect(existsSync(path)).toBe(false)
  })

  it("prints the file's path after the report's, and lists the flag in `diff --help`, which the action probes for", async () => {
    const paths = await writeIRs(workspace.root, BASE, HEAD)
    const run = await runCliIn(workspace.root, [
      "diff",
      "--base",
      paths.base,
      "--head",
      paths.head,
      "--annotations",
    ])
    expect(run.code).toBe(EXIT.SUCCESS)
    expect(run.stdout.split("\n").filter((line) => line.startsWith("→ "))).toEqual([
      `→ ${defaultOutput(workspace.root, "diff.md")}`,
      `→ ${defaultOutput(workspace.root, ANNOTATIONS_JSON_FILENAME)}`,
    ])
    const help = await runCliIn(workspace.root, ["diff", "--help"])
    expect(help.stdout).toContain("--annotations")
  })
})
