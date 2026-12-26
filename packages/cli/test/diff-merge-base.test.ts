import { appendFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  commitAll,
  errorFrom,
  git,
  initRepository,
  linkedWorktrees,
  shortCommit,
  useScratchWorkspace,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { CliError, runDiff } from "../src"
import { GitCommandError } from "../src/git/runner"
import { type FakeGitOptions, fakeGit, type GitOutput, gitOutput } from "./git"
import { diffIn } from "./run-diff"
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

describe("aburi diff <base>...<head> — the head against the merge base", () => {
  it("reports only what the head did since the merge base, not what its base gained", async () => {
    const root = workspace.root
    const branchPoint = await divergedBranches(root)
    await appendFile(resolve(root, "src/two.ts"), declaring("uncommitted"))

    const { report, diff, warnings } = await diffIn(root, "main...HEAD", { failOn: "added" })

    expect(report.summaryLine).toBe("+2 -0 ~0 ↔0 ⤴0")
    expect(report.triggered?.symbols).toEqual(["ts:src/two.ts#two", "ts:src/two.ts#uncommitted"])
    expect(diff.base).toMatchObject({ ref: branchPoint, mergeBaseOf: "main" })
    expect(diff.head.ref).toBe("HEAD")
    expect(warnings).toEqual([])
    expect(await linkedWorktrees(root)).toEqual([])
  })

  it("reads the two-dot form against the base as it stands, with its later commits as undone", async () => {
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

    const { report } = await diffIn(root, "main...feature", { failOn: "added" })

    expect(report.triggered?.symbols).toEqual(["ts:src/two.ts#two"])
    expect(await linkedWorktrees(root)).toEqual([])
  })

  it.each([
    ["read from the working tree", "main...HEAD", "feature"],
    ["checked out apart", "main...feature", "main"],
  ])(
    "pairs a file the head renamed by git's rename against the merge base, with the head %s",
    async (_, refSpec, checkedOut) => {
      const root = workspace.root
      await initRepository(root)
      await writeDiffWorkspace(root, { "src/old.ts": declaring("kept") })
      await commitAll(root, "branch point")
      await git(["checkout", "-q", "-b", "feature"], root)
      await git(["mv", "src/old.ts", "src/new.ts"], root)
      await commitAll(root, "rename")
      await git(["checkout", "-q", "main"], root)
      await git(["rm", "-q", "src/old.ts"], root)
      await commitAll(root, "main drops the original")
      await git(["checkout", "-q", checkedOut], root)

      const { report, diff } = await diffIn(root, refSpec)

      expect(report.summaryLine).toBe("+0 -0 ~0 ↔1 ⤴0")
      expect(diff.symbols).toMatchObject([
        {
          status: "moved",
          before: { id: "ts:src/old.ts#kept" },
          after: { id: "ts:src/new.ts#kept" },
          rationale: "git-rename",
        },
      ])
    },
  )

  it("reads the merge base's own config under --base-config base, not the base ref's, and names it by its commit", async () => {
    const root = workspace.root
    await initRepository(root)
    await writeDiffWorkspace(root, {
      "src/one.ts": declaring("one"),
      "src/legacy.ts": declaring("legacy"),
    })
    await writeConfig(root, { languages: ["lang-typescript"], ignore: ["src/legacy.ts"] })
    await commitAll(root, "branch point")
    const branchPoint = await shortCommit(root, "HEAD")
    await git(["checkout", "-q", "-b", "feature"], root)
    await writeConfig(root, { languages: ["lang-typescript"] })
    await commitAll(root, "stop ignoring legacy")
    await git(["checkout", "-q", "main"], root)
    await writeConfig(root, { languages: ["lang-typescript"] })
    await writeFileAt(root, "src/three.ts", declaring("three"))
    await commitAll(root, "main stops ignoring legacy too")
    await git(["checkout", "-q", "feature"], root)

    const { report, diff } = await diffIn(root, "main...HEAD", {
      baseConfig: "base",
      failOn: "added",
    })

    expect(report.triggered?.symbols).toEqual(["ts:src/legacy.ts#legacy"])
    expect(diff.base.config).toBe(`${branchPoint}:aburi.json`)
    expect(diff.head.config).toBe("aburi.json")
  })
})

type GitAnswers = NonNullable<FakeGitOptions["handlers"]>
type GitAnswer = GitAnswers[string]

const failing =
  (exitCode: number, stderr: string): GitAnswer =>
  (args): GitOutput => {
    throw new GitCommandError(args, exitCode, stderr)
  }

/** The refusal of `main...HEAD` by a git whose other answers are a healthy repository's. */
async function refusalWith(answers: GitAnswers) {
  const { runner, asked } = fakeGit({ handlers: answers })
  const error = await errorFrom(CliError, () =>
    runDiff({
      cwd: workspace.root,
      refSpec: "main...HEAD",
      git: runner,
      outputDir: resolve(workspace.root, "out"),
      warn: () => {},
    }),
  )
  return { error, asked }
}

const UNRELATED = `diff argument "main...HEAD" compares the head with the merge base of the two refs, and 'main' and 'HEAD' share no history. Compare them directly as "main..HEAD".`

describe("aburi diff <base>...<head> — refs it cannot take a merge base of", () => {
  it.each<[string, GitAnswer, "input-error" | "runtime-error", string]>([
    ["prints no commit", () => gitOutput(), "input-error", UNRELATED],
    ["exits 1 saying nothing", failing(1, ""), "input-error", UNRELATED],
    [
      "exits 1 with a trace on stderr",
      failing(1, "trace: built-in: git merge-base --all abc abc\n"),
      "input-error",
      UNRELATED,
    ],
    [
      "prints two commits",
      () => gitOutput("aaa\nbbb\n"),
      "input-error",
      `diff argument "main...HEAD" compares the head with the merge base of the two refs, and 'main' and 'HEAD' have 2, as criss-cross merges leave: aaa, bbb. Name the one to compare with as "<merge base>..HEAD".`,
    ],
    [
      "dies",
      failing(128, "fatal: bad object abc\n"),
      "runtime-error",
      "git could not find the merge base of 'main' and 'HEAD': git merge-base --all abc abc exited with code 128: fatal: bad object abc",
    ],
  ])(
    "stops before any worktree is made when git merge-base %s",
    async (_, answer, code, message) => {
      const { error, asked } = await refusalWith({ "merge-base --all": answer })

      expect(error.code).toBe(code)
      expect(error.message).toBe(message)
      expect(asked).toContain("merge-base --all")
      expect(asked).not.toContain("worktree add")
    },
  )

  it("asks for no merge base in a shallow clone, whose cut history can hide one", async () => {
    const { error, asked } = await refusalWith({
      "rev-parse --is-shallow-repository": () => gitOutput("true\n"),
    })

    expect(error.message).toBe(
      "Repository is shallow. aburi diff requires base ref history. Run: git fetch --unshallow",
    )
    expect(asked).not.toContain("merge-base --all")
  })

  it("refuses two refs with no common history, naming the two-dot form", async () => {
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
  })
})
