import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { commitAll, git, initRepository, useScratchWorkspace } from "@aburi/test-support"
import type { DiffAnnotation } from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  annotation,
  type PlacedAnnotation,
  placedAtItsLines,
  unplaced,
} from "./fixtures/annotations"
import { parseOutputs, runScript } from "./fixtures/scripts"

const scratch = useScratchWorkspace("place-annotations")

const BODY = (value: number): string[] => ["  const x = 1", `  return x + ${value}`]

/** Ten-line gaps keep the two branches' edits of one file far enough apart to merge cleanly. */
const GAP = Array.from({ length: 10 }, (_, i) => `// ${i}`)

interface PullRequest {
  /** The base branch's tip, which the report compared against. */
  readonly baseTip: string
  /** Where the pull request branched off the base. */
  readonly forkPoint: string
  readonly prHead: string
  /** The merge commit a `pull_request` run checks out, which the report read as its head. */
  readonly merge: string
}

/** Writes each file's lines under the fixture repository. */
const writeRepository = (files: Readonly<Record<string, readonly string[]>>): Promise<void> =>
  scratch.writeSources(
    Object.fromEntries(Object.entries(files).map(([path, lines]) => [`repo/${path}`, lines])),
  )

const revParse = async (cwd: string, rev: string): Promise<string> =>
  (await git(["rev-parse", rev], cwd)).trim()

/**
 * A pull request that adds `added` to `a.ts`, deletes `gone` from `gone.ts` and `dropped` from
 * `b.ts`, and edits `first` in `shared.ts`, while its base branch edits `edited` in `b.ts` and
 * `second` in `shared.ts`.
 */
async function pullRequest(): Promise<PullRequest> {
  const root = join(scratch.root, "repo")
  await initRepository(root)
  await writeRepository({
    "src/a.ts": ["export function kept() {", ...BODY(0), "}"],
    "src/gone.ts": [
      "export function gone() {",
      ...BODY(0),
      "}",
      ...GAP,
      "export function stays() {",
      ...BODY(0),
      "}",
    ],
    "src/b.ts": [
      "export function dropped() {",
      ...BODY(0),
      "}",
      ...GAP,
      "export function edited() {",
      ...BODY(0),
      "}",
    ],
    "src/shared.ts": [
      "export function first() {",
      ...BODY(0),
      "}",
      ...GAP,
      "export function second() {",
      ...BODY(0),
      "}",
    ],
  })
  await commitAll(root, "base")
  const forkPoint = await revParse(root, "HEAD")

  await git(["checkout", "-q", "-b", "feature"], root)
  await writeRepository({
    "src/a.ts": [
      "export function kept() {",
      ...BODY(0),
      "}",
      "",
      "export function added() {",
      ...BODY(1),
      "}",
    ],
    "src/gone.ts": [...GAP, "export function stays() {", ...BODY(0), "}"],
    "src/b.ts": [...GAP, "export function edited() {", ...BODY(0), "}"],
    "src/shared.ts": [
      "export function first() {",
      ...BODY(1),
      "}",
      ...GAP,
      "export function second() {",
      ...BODY(0),
      "}",
    ],
  })
  await commitAll(root, "pull request")
  const prHead = await revParse(root, "HEAD")

  await git(["checkout", "-q", "main"], root)
  await writeRepository({
    "src/b.ts": [
      "export function dropped() {",
      ...BODY(0),
      "}",
      ...GAP,
      "export function edited() {",
      ...BODY(2),
      "}",
    ],
    "src/shared.ts": [
      "export function first() {",
      ...BODY(0),
      "}",
      ...GAP,
      "export function second() {",
      ...BODY(2),
      "}",
    ],
  })
  await commitAll(root, "base moves on")
  const baseTip = await revParse(root, "HEAD")

  await git(["checkout", "-q", "--detach", baseTip], root)
  await git(["merge", "-q", "--no-ff", "-m", "merge", "feature"], root)
  return { baseTip, forkPoint, prHead, merge: await revParse(root, "HEAD") }
}

const ADDED = annotation({
  section: "added",
  side: "head",
  symbol: "src/a.ts#added",
  file: "src/a.ts",
  startLine: 6,
  endLine: 9,
})
const BOTH_EDITED = annotation({
  section: "logic",
  side: "head",
  symbol: "src/shared.ts#first",
  file: "src/shared.ts",
  startLine: 1,
  endLine: 4,
})
const GONE = annotation({
  section: "removed",
  side: "base",
  symbol: "src/gone.ts#gone",
  file: "src/gone.ts",
  startLine: 1,
  endLine: 4,
})
const DROPPED_FROM_EDITED = annotation({
  section: "removed",
  side: "base",
  symbol: "src/b.ts#dropped",
  file: "src/b.ts",
  startLine: 1,
  endLine: 4,
})
const ALL = [ADDED, BOTH_EDITED, GONE, DROPPED_FROM_EDITED]

interface Placed {
  readonly mode: string
  readonly commit: string
  readonly annotations: readonly PlacedAnnotation[]
}

interface Place {
  readonly status: number
  readonly stdout: string
  readonly stderr: string
  readonly outputs: Record<string, string>
  /** `github-annotations.json`, when the script wrote it. */
  readonly placed: Placed | null
}

async function writeAnnotations(
  sides: { readonly base?: string; readonly head?: string },
  annotations: readonly DiffAnnotation[] = ALL,
): Promise<string> {
  const path = join(scratch.root, "report", "annotations.json")
  await scratch.writeSource(
    "report/annotations.json",
    JSON.stringify({
      $schema: "https://aburi.dev/schema/aburi.annotations.v1.json",
      generator: { name: "aburi", version: "0.0.0" },
      base: { ref: "main", ...(sides.base === undefined ? {} : { commit: sides.base }) },
      head: { ref: "HEAD", ...(sides.head === undefined ? {} : { commit: sides.head }) },
      annotations,
    }),
  )
  return path
}

async function place(env: Readonly<Record<string, string>>): Promise<Place> {
  const outputPath = join(scratch.root, "github-output")
  await writeFile(outputPath, "")
  const run = await runScript("place-annotations.mjs", {
    cwd: join(scratch.root, "repo"),
    env: {
      HOME: scratch.root,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: join(scratch.root, "absent-gitconfig"),
      GITHUB_OUTPUT: outputPath,
      ...env,
    },
  })
  const placedPath = join(scratch.root, "report", "github-annotations.json")
  const placed = await readFile(placedPath, "utf8").then(
    (text) => JSON.parse(text) as Placed,
    () => null,
  )
  return { ...run, outputs: parseOutputs(await readFile(outputPath, "utf8")), placed }
}

describe("place-annotations.mjs", () => {
  it("places a head Symbol on the pull request's head only where that commit holds the file the report read", async () => {
    const pr = await pullRequest()
    const run = await place({
      ANNOTATIONS_PATH: await writeAnnotations({ base: pr.baseTip, head: pr.merge }),
      MODE: "check",
      TARGET_SHA: pr.prHead,
    })
    expect(run.status).toBe(0)
    expect(run.placed).toEqual({
      mode: "check",
      commit: pr.prHead,
      annotations: [
        placedAtItsLines(ADDED),
        unplaced(BOTH_EDITED),
        unplaced(GONE),
        unplaced(DROPPED_FROM_EDITED),
      ],
    })
    expect(run.outputs).toEqual({
      "placed-path": join(scratch.root, "report", "github-annotations.json"),
      "placed-commit": pr.prHead,
    })
    expect(run.stdout).toBe(
      `Placed 1 of 4 annotation(s) at ${pr.prHead}; 3 stay in the run's summary.\n`,
    )
  })

  it("places a removed Symbol in a review where the pull request's base holds the file the report read", async () => {
    const pr = await pullRequest()
    const run = await place({
      ANNOTATIONS_PATH: await writeAnnotations({ base: pr.baseTip, head: pr.merge }),
      MODE: "review",
      TARGET_SHA: pr.prHead,
    })
    expect(run.placed).toEqual({
      mode: "review",
      commit: pr.prHead,
      annotations: [
        placedAtItsLines(ADDED),
        unplaced(BOTH_EDITED),
        placedAtItsLines(GONE),
        unplaced(DROPPED_FROM_EDITED),
      ],
    })
  })

  it("reads the report's own head when no target is named, so a report from the fork point places every Symbol of a review", async () => {
    const pr = await pullRequest()
    const head = await place({
      ANNOTATIONS_PATH: await writeAnnotations({ base: pr.forkPoint, head: pr.prHead }),
      MODE: "review",
    })
    expect(head.placed?.commit).toBe(pr.prHead)
    expect(head.placed?.annotations).toEqual(ALL.map(placedAtItsLines))
    expect(head.stdout).toBe(
      `Placed 4 of 4 annotation(s) at ${pr.prHead}; 0 are counted in the review's body.\n`,
    )
  })

  it("places nothing in a file the target commit does not hold", async () => {
    const pr = await pullRequest()
    const elsewhere = annotation({ file: "src/missing.ts" })
    const run = await place({
      ANNOTATIONS_PATH: await writeAnnotations({ base: pr.baseTip, head: pr.merge }, [elsewhere]),
      MODE: "check",
      TARGET_SHA: pr.prHead,
    })
    expect(run.placed?.annotations).toEqual([unplaced(elsewhere)])
  })

  it("names a side's commit this clone lacks, and the checkout that fetches it", async () => {
    const pr = await pullRequest()
    const absent = "f".repeat(40)
    const run = await place({
      ANNOTATIONS_PATH: await writeAnnotations({ base: pr.baseTip, head: pr.merge }),
      MODE: "check",
      TARGET_SHA: absent,
    })
    expect(run.status).toBe(2)
    expect(run.stderr).toContain(`::error::${absent} is not in this clone`)
    expect(run.stderr).toContain("fetch-depth: 0")
    expect(run.placed).toBeNull()
  })

  it("reports git's own words, not a shallow clone, when git cannot answer at all", async () => {
    await scratch.writeSource("repo/README.md", "not a repository")
    const run = await place({
      ANNOTATIONS_PATH: await writeAnnotations({ base: "1".repeat(40), head: "2".repeat(40) }),
      MODE: "check",
      GIT_CEILING_DIRECTORIES: scratch.root,
    })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain("not a git repository")
    expect(run.stderr).not.toContain("fetch-depth")
    expect(run.placed).toBeNull()
  })

  it.each([
    ["an empty path", { ANNOTATIONS_PATH: "", MODE: "check" }, "ANNOTATIONS_PATH is empty"],
    ["an unknown mode", { MODE: "both" }, 'MODE must be check or review (got "both")'],
    [
      "a short target",
      { MODE: "check", TARGET_SHA: "abc123" },
      'TARGET_SHA must be a full commit SHA, or empty (got "abc123")',
    ],
  ])("refuses %s with exit 2", async (_case, env, said) => {
    await initRepository(join(scratch.root, "repo"))
    const run = await place({ ANNOTATIONS_PATH: await writeAnnotations({}), ...env })
    expect(run.status).toBe(2)
    expect(run.stderr).toContain(`::error::${said}`)
  })

  it("refuses a report that compared IR files, whose lines no commit holds", async () => {
    await initRepository(join(scratch.root, "repo"))
    const run = await place({ ANNOTATIONS_PATH: await writeAnnotations({}), MODE: "check" })
    expect(run.status).toBe(2)
    expect(run.stderr).toContain("names no commit for its sides")
    expect(run.placed).toBeNull()
  })

  it("refuses a file that is not annotations.json", async () => {
    await initRepository(join(scratch.root, "repo"))
    await scratch.writeSource("report/annotations.json", "{}")
    const run = await place({
      ANNOTATIONS_PATH: join(scratch.root, "report", "annotations.json"),
      MODE: "check",
    })
    expect(run.status).toBe(2)
    expect(run.stderr).toContain("could not be read (it holds no annotations array)")
  })
})
