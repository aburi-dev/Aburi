import { resolve } from "node:path"
import { commitAll, errorFrom, git, initRepository, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { CliError, runDiff } from "../src"
import { fakeGit } from "./git"
import { TYPESCRIPT, writeConfig, writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("diff-refspec")

/** The refusal of a spec, which must come before any git command runs. */
async function refusalOf(refSpec: string): Promise<CliError> {
  const { runner, asked } = fakeGit()
  const error = await errorFrom(CliError, () =>
    runDiff({
      cwd: workspace.root,
      refSpec,
      git: runner,
      outputDir: resolve(workspace.root, "out"),
      warn: () => {},
    }),
  )
  expect(error.code).toBe("input-error")
  expect(asked).toEqual([])
  return error
}

describe("aburi diff — a ref spec it refuses", () => {
  it.each([
    ["main", "is not a valid ref spec"],
    ["a..b..c", "is not a valid ref spec"],
    ["a...b..c", "is not a valid ref spec"],
    ["main....HEAD", "is not a valid ref spec"],
    ["main..", 'must contain non-empty base and head refs on either side of "..".'],
    ["main...", 'must contain non-empty base and head refs on either side of "...".'],
    ["...HEAD", 'must contain non-empty base and head refs on either side of "...".'],
  ])("refuses %s at exit 2", async (refSpec, says) => {
    expect((await refusalOf(refSpec)).message).toContain(says)
  })
})

describe("aburi diff — a ref spec it accepts", () => {
  it.each(["v1.2.0..v1.3.0", "v1.2.0...v1.3.0"])(
    "keeps refs that contain dots of their own whole, on both sides of %s",
    async (refSpec) => {
      const root = workspace.root
      await initRepository(root)
      await writeConfig(root, TYPESCRIPT)
      await writeFileAt(root, "src/a.ts", "export function one(): number { return 1 }\n")
      await commitAll(root, "v1.2.0")
      await git(["tag", "v1.2.0"], root)
      await writeFileAt(root, "src/b.ts", "export function two(): number { return 2 }\n")
      await commitAll(root, "v1.3.0")
      await git(["tag", "v1.3.0"], root)

      const report = await runDiff({
        cwd: root,
        refSpec,
        outputDir: resolve(root, "out"),
        warn: () => {},
      })

      expect(report.summaryLine).toBe("+1 -0 ~0 ↔0 ⤴0")
    },
  )
})
