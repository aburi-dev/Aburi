import { rm } from "node:fs/promises"
import { resolve } from "node:path"
import {
  commitAll,
  escapedForPattern,
  git,
  initRepository,
  useScratchWorkspace,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { EXIT, type ExitCode } from "../src"
import { runCliIn } from "./run-cli"
import { STUB_PLUGIN, stubPluginRunning, writeStubWorkspace } from "./stub-language"
import { writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("diff-revision-errors")

type Files = Readonly<Record<string, string | null>>

const PNPM_WORKSPACE = { "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n" }

/** A stub workspace on `main` whose commit holds `base`; the working tree then changed to `head`. */
async function repository(base: Files, head: Files, plugin = STUB_PLUGIN): Promise<string> {
  const root = workspace.root
  await writeStubWorkspace(root, ["ok.stub"])
  await writeFileAt(root, "lang-stub.mjs", plugin)
  await writeFiles(root, base)
  await initRepository(root)
  await commitAll(root, "base")
  await writeFiles(root, head)
  return root
}

async function writeFiles(root: string, files: Files): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) await rm(resolve(root, path))
    else await writeFileAt(root, path, content)
  }
}

async function shortCommit(root: string, ref: string): Promise<string> {
  return (await git(["rev-parse", "--short", ref], root)).trim()
}

/** One line that starts with `start`, whatever V8 then says of a JSON text. */
function lineStarting(start: string): RegExp {
  return new RegExp(`^${escapedForPattern(start)}[^\n]*\n$`)
}

/** The last line, which starts with `start`, after any others. */
function lastLineStarting(start: string): RegExp {
  return new RegExp(`(?:^|\n)${escapedForPattern(start)}[^\n]*\n$`)
}

const JSON_FAULT = "Failed to resolve components: Failed to parse JSON at"

const SCAN_MODES = ["--parallel-scans", "--no-parallel-scans"] as const

/** Each row once per scan mode, the flag second, after the row's name. */
function withEachScanMode<Rest extends readonly unknown[]>(
  rows: readonly (readonly [string, ...Rest])[],
): (readonly [string, (typeof SCAN_MODES)[number], ...Rest])[] {
  return rows.flatMap(([name, ...rest]) => SCAN_MODES.map((flag) => [name, flag, ...rest] as const))
}

describe("aburi diff — a scan of a checked-out revision that fails", () => {
  const failures: [string, Files, Files, string, ExitCode, string, string | null][] = [
    [
      "a workspace manifest that does not parse",
      { ...PNPM_WORKSPACE, "packages/a/package.json": "{" },
      { "packages/a/package.json": '{ "name": "a" }' },
      STUB_PLUGIN,
      EXIT.INPUT_ERROR,
      `${JSON_FAULT} main:packages/a/package.json: `,
      null,
    ],
    [
      "a directory no Component id can be derived from",
      { ...PNPM_WORKSPACE, "packages/日本/package.json": "{}" },
      { "packages/日本/package.json": null },
      STUB_PLUGIN,
      EXIT.INPUT_ERROR,
      "Failed to resolve components: Cannot derive a Component id",
      null,
    ],
    [
      "a plugin that fails to initialize, naming a file of the checkout",
      { "base.marker": "" },
      { "base.marker": null },
      stubPluginRunning({
        init: `    const { existsSync } = await import("node:fs")
    const { join } = await import("node:path")
    const marker = join(ctx.workspaceRoot, "base.marker")
    if (existsSync(marker)) throw new Error("refusing " + marker + ".")`,
      }),
      EXIT.GATE,
      'Plugin "lang-stub" failed to initialize: refusing main:base.marker.',
      "caused by: Error: refusing main:base.marker.",
    ],
    [
      "an IR that fails its integrity check",
      { "unkind.stub": "unkind.stub" },
      { "unkind.stub": null },
      STUB_PLUGIN.replace(
        'kind: "function"',
        'kind: ctx.file.path.includes("unkind") ? "gadget" : "function"',
      ),
      EXIT.RUNTIME,
      "IR integrity check failed",
      null,
    ],
  ]

  it.each(withEachScanMode(failures))(
    "says %s by the base's ref and commit (%s)",
    async (_, flag, base, head, plugin, exitCode, says, cause) => {
      const root = await repository(base, head, plugin)

      const run = await runCliIn(root, [
        "diff",
        "main..HEAD",
        flag,
        ...(cause === null ? [] : ["--log-level", "debug"]),
      ])

      expect(run.code).toBe(exitCode)
      const said = `base ref "main" (${await shortCommit(root, "main")}): ${says}`
      if (cause === null) {
        expect(run.stderr).toMatch(lineStarting(said))
      } else {
        expect(run.stderr.split("\n")).toEqual(expect.arrayContaining([said, cause]))
      }
    },
  )

  it.each(SCAN_MODES)(
    "says a head checked out apart that fails by its ref and commit (%s)",
    async (flag) => {
      const root = await repository({}, { ...PNPM_WORKSPACE, "packages/a/package.json": "{" })
      await git(["checkout", "-q", "-b", "next"], root)
      await commitAll(root, "head")
      await git(["tag", "v2"], root)
      await git(["checkout", "-q", "main"], root)

      const run = await runCliIn(root, ["diff", "main..v2", flag])

      expect(run.code).toBe(EXIT.INPUT_ERROR)
      expect(run.stderr).toMatch(
        lineStarting(
          `head ref "v2" (${await shortCommit(root, "v2")}): ${JSON_FAULT} v2:packages/a/package.json: `,
        ),
      )
    },
  )

  it("says a merge base that fails by the two refs and its commit, its paths by that commit", async () => {
    const root = await repository({ ...PNPM_WORKSPACE, "packages/a/package.json": "{" }, {})
    const mergeBase = await shortCommit(root, "main")
    await git(["checkout", "-q", "-b", "feature"], root)
    await writeFileAt(root, "packages/a/package.json", '{ "name": "a" }')
    await commitAll(root, "fix")
    await git(["checkout", "-q", "main"], root)
    await writeFileAt(root, "later.stub", "later.stub")
    await commitAll(root, "later")
    await git(["checkout", "-q", "feature"], root)

    const run = await runCliIn(root, ["diff", "main...HEAD", "--no-parallel-scans"])

    expect(run.code).toBe(EXIT.INPUT_ERROR)
    expect(run.stderr).toMatch(
      lineStarting(
        `merge base of "main" and "HEAD" (${mergeBase}): ${JSON_FAULT} ${mergeBase}:packages/a/package.json: `,
      ),
    )
  })

  it.each<[string, (root: string, commit: string) => Promise<string>, boolean]>([
    ["its full id", async (_, commit) => commit, false],
    [
      "its id in capitals, shorter than git abbreviates",
      async (_, c) => c.slice(0, 5).toUpperCase(),
      false,
    ],
    [
      "a branch named for its first hex digit",
      async (root, commit) => branchedAt(root, commit.slice(0, 1)),
      true,
    ],
    [
      "a branch named for its first four hex digits",
      async (root, commit) => branchedAt(root, commit.slice(0, 4)),
      true,
    ],
  ])(
    "names a base spelled as %s by that spelling, with the id beside it only for a branch",
    async (_, spelled, idBeside) => {
      const root = await repository(
        { ...PNPM_WORKSPACE, "packages/a/package.json": "{" },
        { "packages/a/package.json": '{ "name": "a" }' },
      )
      const commit = (await git(["rev-parse", "main"], root)).trim()
      const ref = await spelled(root, commit)

      const run = await runCliIn(root, ["diff", `${ref}..HEAD`, "--no-parallel-scans"])

      expect(run.code).toBe(EXIT.INPUT_ERROR)
      const id = idBeside ? ` (${await shortCommit(root, "main")})` : ""
      // Below the warning git gives, while it collects renames, of a branch named as an id would be.
      expect(run.stderr).toMatch(
        lastLineStarting(`base ref "${ref}"${id}: ${JSON_FAULT} ${ref}:packages/a/package.json: `),
      )
    },
  )

  const workingTreeFaults: [string, Files, string, ExitCode, string][] = [
    [
      "a working-tree aburi.json that does not parse, with --output-dir",
      { "aburi.json": "{ broken" },
      STUB_PLUGIN,
      EXIT.INPUT_ERROR,
      "Failed to load Aburi config: ",
    ],
    [
      "a working-tree plugin that throws as it loads",
      {},
      'throw new Error("no stub today")\n',
      EXIT.GATE,
      "no stub today",
    ],
    [
      "a working-tree workspace manifest that does not parse",
      { "packages/a/package.json": "{" },
      STUB_PLUGIN,
      EXIT.INPUT_ERROR,
      JSON_FAULT,
    ],
  ]

  it.each(withEachScanMode(workingTreeFaults))(
    "says %s as aburi scan would, of no revision (%s)",
    async (_, flag, head, plugin, exitCode, says) => {
      const root = await repository(
        { ...PNPM_WORKSPACE, "packages/a/package.json": '{ "name": "a" }' },
        { ...head, "lang-stub.mjs": plugin },
      )

      const run = await runCliIn(root, ["diff", "main..HEAD", flag, "--output-dir", "out"])

      expect(run.code).toBe(exitCode)
      expect(run.stderr).toContain(says)
      expect(run.stderr).not.toContain("base ref")
    },
  )
})

async function branchedAt(root: string, name: string): Promise<string> {
  await git(["branch", name, "main"], root)
  return name
}
