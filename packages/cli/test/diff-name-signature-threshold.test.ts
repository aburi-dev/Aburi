import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { fp, sig, symbolAt, useScratchWorkspace } from "@aburi/test-support"
import type { DiffResult } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { EXIT } from "../src"
import { pathExists } from "../src/fs-probe"
import { diffDocuments, documentWith } from "./ir-documents"
import { runCliIn } from "./run-cli"
import { TYPESCRIPT, writeConfig, writeIRs } from "./workspace"

const workspace = useScratchWorkspace("diff-name-signature-threshold")

const FIND_USER = sig({ inputs: [{ name: "id", type: "string" }], outputs: ["User"] })
const method = (file: string, name: string, seed: string) =>
  symbolAt(file, name, 1, { kind: "method", signature: FIND_USER, fingerprint: fp(seed) })

/** A member that turned plural and moved file: its name and signature score 2/3. */
const BASE = documentWith({ symbols: [method("src/a.ts", "UserRepo.getUser", "a")] })
const HEAD = documentWith({ symbols: [method("src/b.ts", "UserRepo.getUsers", "b")] })

async function diffConfiguredWith(
  threshold?: number | null,
  options: Parameters<typeof diffDocuments>[3] = {},
) {
  await writeConfig(
    workspace.root,
    threshold === undefined
      ? TYPESCRIPT
      : { ...TYPESCRIPT, diff: { nameSignatureThreshold: threshold } },
  )
  const { report, warnings } = await diffDocuments(workspace.root, BASE, HEAD, options)
  return {
    diff: JSON.parse(await readFile(report.diffJsonPath ?? "", "utf8")) as DiffResult,
    markdown: await readFile(report.diffMdPath ?? "", "utf8"),
    warnings,
  }
}

const NOTE =
  "> ℹ **Renames were paired at a name-and-signature threshold of 0.66**, set by `diff.nameSignatureThreshold` in place of the automatic one."

describe("aburi diff — diff.nameSignatureThreshold", () => {
  it("pairs at the configured threshold, and says so in diff.json and under the Summary", async () => {
    const { diff, markdown } = await diffConfiguredWith(0.66)

    expect(diff.summary).toMatchObject({ movedChanged: 1, added: 0, removed: 0 })
    expect(diff.matching).toEqual({ nameSignatureThreshold: 0.66 })
    expect(markdown.split("\n").slice(2, 5)).toEqual([
      expect.stringMatching(/^\*\*Summary\*\*: /),
      "",
      NOTE,
    ])
  })

  it.each([
    ["with no threshold configured", undefined],
    ["with null, the automatic threshold", null],
  ])("leaves the pair to the automatic threshold %s, and records nothing", async (_, threshold) => {
    const { diff, markdown } = await diffConfiguredWith(threshold)

    expect(diff.summary).toMatchObject({ movedChanged: 0, added: 1, removed: 1 })
    expect(diff).not.toHaveProperty("matching")
    expect(markdown).not.toContain("name-and-signature threshold")
  })

  it.each([
    ["the title, the summary and the note that says so", undefined, {}],
    ["the title, the summary, the threshold's note and the note that says so", 0.66, {}],
    [
      "the title, the summary, the threshold's note, the filter's note and the note that says so",
      0.66,
      { filter: "added" },
    ],
  ] as const)(
    "names %s as what a cap below them cannot drop",
    async (parts, threshold, options) => {
      const { warnings } = await diffConfiguredWith(threshold, { ...options, maxBytes: 10 })

      expect(warnings.join("\n")).toContain(
        `every section was dropped and ${parts} alone exceed it.`,
      )
    },
  )

  it("refuses a threshold finer than hundredths before writing anything (exit 2)", async () => {
    await writeConfig(workspace.root, { ...TYPESCRIPT, diff: { nameSignatureThreshold: 0.665 } })
    const paths = await writeIRs(workspace.root, BASE, HEAD)

    const run = await runCliIn(workspace.root, [
      "diff",
      "--base",
      paths.base,
      "--head",
      paths.head,
      "--output-dir",
      "reports",
    ])

    expect(run.code).toBe(EXIT.INPUT_ERROR)
    expect(run.stderr).toContain(
      "/diff/nameSignatureThreshold must have at most two decimal places (got 0.665); use 0.66 or 0.67.",
    )
    expect(await pathExists(join(workspace.root, "reports"))).toBe(false)
  })
})
