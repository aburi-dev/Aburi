import { appendFile, readFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  commitAll,
  errorFrom,
  git,
  initRepository,
  recordingLogger,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { DiffResult } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { CliError, runDiff } from "../src"
import { GitCommandError } from "../src/git/runner"
import { fakeGit } from "./git"
import { writeConfig, writeDiffWorkspace, writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("diff-merge-base")

const declaring = (name: string): string => `export function ${name}(): number { return 1 }\n`

/**
 * `main` declares `one()`; `feature` branched from it and added `two()`; `main` then went on to add
 * `three()`, which `feature` never merged. `feature` is checked out.
 */
async function divergedBranches(root: string): Promise<string> {
  await initRepository(root)
  await writeDiffWorkspace(root, { "src/one.ts": declaring("one") })
  await commitAll(root, "branch point")
  const branchPoint = (await git(["rev-parse", "HEAD"], root)).trim()
  await git(["checkout", "-q", "-b", "feature"], root)
  await writeFileAt(root, "src/two.ts", declaring("two"))
  await commitAll(root, "feature")
  await git(["checkout", "-q", "main"], root)
  await writeFileAt(root, "src/three.ts", declaring("three"))
  await commitAll(root, "main moves on")
  await git(["checkout", "-q", "feature"], root)
  return branchPoint
}

async function diffIn(root: string, refSpec: string, baseConfig?: string) {
  const log = recordingLogger()
  const report = await runDiff({
    cwd: root,
    refSpec,
    outputDir: resolve(root, "out"),
    failOn: "added,removed",
    ...(baseConfig === undefined ? {} : { baseConfig }),
    warn: log.warn,
  })
  const diff = JSON.parse(await readFile(report.diffJsonPath ?? "", "utf8")) as DiffResult
  return { report, diff, warnings: log.warnings }
}

async function worktreesOf(root: string): Promise<string[]> {
  const listing = await git(["worktree", "list", "--porcelain"], root)
  return listing.split("\n").filter((line) => line.startsWith("worktree "))
}

describe("aburi diff <base>...<head> — the head against the merge base", () => {
  it("reports what the branch did since it branched, not what its base gained since", async () => {
    const root = workspace.root
    const branchPoint = await divergedBranches(root)
    await appendFile(resolve(root, "src/two.ts"), declaring("uncommitted"))

    const { report, diff, warnings } = await diffIn(root, "main...HEAD")

    expect(report.summaryLine).toBe("+2 -0 ~0 ↔0 ⤴0")
    expect(report.triggered?.symbols).toEqual(["ts:src/two.ts#two", "ts:src/two.ts#uncommitted"])
    expect(diff.base.ref).toBe(branchPoint)
    expect(diff.head.ref).toBe("HEAD")
    expect(warnings).toEqual([])
    expect(await worktreesOf(root)).toHaveLength(1)
  })

  it("reads the two-dot form as before, with the base's later commits as undone", async () => {
    const root = workspace.root
    await divergedBranches(root)

    const { report } = await diffIn(root, "main..HEAD")

    expect(report.summaryLine).toBe("+1 -1 ~0 ↔0 ⤴0")
  })

  it("reads a head that is not checked out as committed", async () => {
    const root = workspace.root
    await divergedBranches(root)
    await git(["checkout", "-q", "main"], root)
    await appendFile(resolve(root, "src/one.ts"), declaring("uncommitted"))

    const { report } = await diffIn(root, "main...feature")

    expect(report.triggered?.symbols).toEqual(["ts:src/two.ts#two"])
    expect(await worktreesOf(root)).toHaveLength(1)
  })

  it("reads the merge base's own config under --base-config base, and names it by its commit", async () => {
    const root = workspace.root
    await initRepository(root)
    await writeDiffWorkspace(root, {
      "src/one.ts": declaring("one"),
      "src/legacy.ts": declaring("legacy"),
    })
    await writeConfig(root, { languages: ["lang-typescript"], ignore: ["src/legacy.ts"] })
    await commitAll(root, "branch point")
    const branchPoint = (await git(["rev-parse", "--short", "HEAD"], root)).trim()
    await git(["checkout", "-q", "-b", "feature"], root)
    await writeConfig(root, { languages: ["lang-typescript"] })
    await commitAll(root, "stop ignoring legacy")
    await git(["checkout", "-q", "main"], root)
    await writeFileAt(root, "src/three.ts", declaring("three"))
    await commitAll(root, "main moves on")
    await git(["checkout", "-q", "feature"], root)

    const { report, diff } = await diffIn(root, "main...HEAD", "base")

    expect(report.triggered?.symbols).toEqual(["ts:src/legacy.ts#legacy"])
    expect(diff.base.config).toBe(`${branchPoint}:aburi.json`)
    expect(diff.head.config).toBe("aburi.json")
  })
})

describe("aburi diff <base>...<head> — refs it cannot take a merge base of", () => {
  it("refuses two refs with no common history, naming the two-dot form, before checking anything out", async () => {
    const root = workspace.root
    await initRepository(root)
    await writeDiffWorkspace(root, { "src/one.ts": declaring("one") })
    await commitAll(root, "main")
    await git(["checkout", "-q", "--orphan", "other"], root)
    await commitAll(root, "unrelated")

    const error = await errorFrom(CliError, () => diffIn(root, "main...other"))

    expect(error.code).toBe("input-error")
    expect(error.message).toBe(
      `diff argument "main...other" compares the head with the merge base of the two refs, and 'main' and 'other' share no history. Compare them directly as "main..other".`,
    )
    expect(await worktreesOf(root)).toHaveLength(1)
  })

  it("refuses refs with more than one merge base, naming each, rather than picking one", async () => {
    const root = workspace.root
    await initRepository(root)
    await writeDiffWorkspace(root, { "src/one.ts": declaring("one") })
    await commitAll(root, "root")
    await git(["checkout", "-q", "-b", "x"], root)
    await writeFileAt(root, "src/x.ts", declaring("x"))
    await commitAll(root, "x")
    const x = (await git(["rev-parse", "HEAD"], root)).trim()
    await git(["checkout", "-q", "-b", "y", "main"], root)
    await writeFileAt(root, "src/y.ts", declaring("y"))
    await commitAll(root, "y")
    const y = (await git(["rev-parse", "HEAD"], root)).trim()
    await git(["merge", "-q", "--no-ff", "-m", "y takes x", x], root)
    await git(["checkout", "-q", "x"], root)
    await git(["merge", "-q", "--no-ff", "-m", "x takes y", y], root)

    const error = await errorFrom(CliError, () => diffIn(root, "y...x"))

    expect(error.code).toBe("input-error")
    expect(error.message).toContain("and 'y' and 'x' have 2, as criss-cross merges leave: ")
    expect(error.message).toContain(x)
    expect(error.message).toContain(y)
    expect(error.message).toContain('Name the one to compare with as "<merge base>..x".')
    expect(await worktreesOf(root)).toHaveLength(1)
  })

  it("stops with git's own words when git fails to answer", async () => {
    const { runner } = fakeGit({
      handlers: {
        "merge-base --all": () => {
          throw new GitCommandError("git merge-base exited with code 128", 128, "fatal: bad object")
        },
      },
    })

    const error = await errorFrom(CliError, () =>
      runDiff({
        cwd: workspace.root,
        refSpec: "main...HEAD",
        git: runner,
        outputDir: resolve(workspace.root, "out"),
        warn: () => {},
      }),
    )

    expect(error.code).toBe("runtime-error")
    expect(error.message).toBe(
      "git could not find the merge base of 'main' and 'HEAD': git merge-base exited with code 128",
    )
  })
})
