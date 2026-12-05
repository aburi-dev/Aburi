import { rm } from "node:fs/promises"
import { resolve } from "node:path"
import { commitAll, git, initRepository, useScratchWorkspace } from "@aburi/test-support"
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
  return new RegExp(`^${start.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\n]*\n$`)
}

const JSON_FAULT = "Failed to resolve components: Failed to parse JSON at"

describe("aburi diff — a scan of a checked-out revision that fails", () => {
  const failures: [string, Files, Files, string, ExitCode, string][] = [
    [
      "a workspace manifest that does not parse",
      { ...PNPM_WORKSPACE, "packages/a/package.json": "{" },
      { "packages/a/package.json": '{ "name": "a" }' },
      STUB_PLUGIN,
      EXIT.INPUT_ERROR,
      `${JSON_FAULT} main:packages/a/package.json: `,
    ],
    [
      "a directory no Component id can be derived from",
      { ...PNPM_WORKSPACE, "packages/日本/package.json": "{}" },
      { "packages/日本/package.json": null },
      STUB_PLUGIN,
      EXIT.INPUT_ERROR,
      'Failed to resolve components: Cannot derive a Component id from directory name "日本" at "packages/日本": kebab-casing it yields "", which is not ASCII kebab-case. Rename it, or declare the component explicitly under components[] in aburi.json.',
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
      'IR integrity check failed (1): [#8] stub:unkind.stub#unkind_stub: Symbol.kind "gadget" is not in the core enum',
    ],
  ]

  it.each(
    failures.flatMap((failure) =>
      ["--parallel-scans", "--no-parallel-scans"].map((flag) => [...failure, flag] as const),
    ),
  )(
    "says %s by the base's ref and commit (%s)",
    async (_, base, head, plugin, exitCode, says, flag) => {
      const root = await repository(base, head, plugin)

      const run = await runCliIn(root, ["diff", "main..HEAD", flag])

      expect(run.code).toBe(exitCode)
      expect(run.stderr).toMatch(
        lineStarting(`base ref "main" (${await shortCommit(root, "main")}): ${says}`),
      )
    },
  )

  it("says a head checked out apart that fails by its ref and commit", async () => {
    const root = await repository({}, { ...PNPM_WORKSPACE, "packages/a/package.json": "{" })
    await git(["checkout", "-q", "-b", "next"], root)
    await commitAll(root, "head")
    await git(["tag", "v2"], root)
    await git(["checkout", "-q", "main"], root)

    const run = await runCliIn(root, ["diff", "main..v2"])

    expect(run.code).toBe(EXIT.INPUT_ERROR)
    expect(run.stderr).toMatch(
      lineStarting(
        `head ref "v2" (${await shortCommit(root, "v2")}): ${JSON_FAULT} v2:packages/a/package.json: `,
      ),
    )
  })

  it("names a ref spelled as the commit's id once", async () => {
    const root = await repository(
      { ...PNPM_WORKSPACE, "packages/a/package.json": "{" },
      { "packages/a/package.json": '{ "name": "a" }' },
    )
    const commit = (await git(["rev-parse", "main"], root)).trim()

    const run = await runCliIn(root, ["diff", `${commit}..HEAD`])

    expect(run.stderr).toMatch(
      lineStarting(`base ref "${commit}": ${JSON_FAULT} ${commit}:packages/a/package.json: `),
    )
  })
})
