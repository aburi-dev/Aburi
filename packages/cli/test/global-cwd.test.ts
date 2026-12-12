import { chmod, mkdir, readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { commitAll, initRepository, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { DIFF_JSON_FILENAME, EXIT, IR_JSON_FILENAME } from "../src"
import { pathExists } from "../src/fs-probe"
import { runCliIn } from "./run-cli"
import { defaultOutput, TYPESCRIPT, writeConfig, writeFileAt, writePackageJson } from "./workspace"

const workspace = useScratchWorkspace("global-cwd")

/** A workspace at `<root>/app` whose config ignores `src/skipped.ts`, and a caller beside it. */
async function appBesideCaller(): Promise<{ app: string; caller: string }> {
  const app = resolve(workspace.root, "app")
  const caller = resolve(workspace.root, "caller")
  await writePackageJson(app, { name: "app", private: true })
  await writeConfig(app, { ...TYPESCRIPT, ignore: ["src/skipped.ts"] })
  await writeFileAt(app, "src/a.ts", "export function alpha() { return 1 }\n")
  await writeFileAt(app, "src/skipped.ts", "export function skipped() { return 2 }\n")
  await mkdir(caller, { recursive: true })
  return { app, caller }
}

const symbolNames = async (path: string): Promise<string[]> =>
  (JSON.parse(await readFile(path, "utf8")) as IR).symbols.map((symbol) => symbol.name)

describe("aburi --cwd", () => {
  it.each([
    ["before the command, absolute", (app: string) => ["--cwd", app, "scan"]],
    ["after the command, absolute", (app: string) => ["scan", "--cwd", app]],
    ["relative to where it was started", () => ["--cwd", "../app", "scan"]],
  ])("scans the workspace it names with the config found there, written %s", async (_, argv) => {
    const { app, caller } = await appBesideCaller()

    const run = await runCliIn(caller, argv(app))

    expect(run.code).toBe(EXIT.SUCCESS)
    expect(await symbolNames(defaultOutput(app, IR_JSON_FILENAME))).toEqual(["alpha"])
    expect(await pathExists(defaultOutput(caller))).toBe(false)
  })

  it("reads a relative path in another option against the directory it names", async () => {
    const { app, caller } = await appBesideCaller()

    const run = await runCliIn(caller, ["--cwd", app, "scan", "--output-dir", "reports"])

    expect(run.code).toBe(EXIT.SUCCESS)
    expect(await pathExists(resolve(app, "reports", IR_JSON_FILENAME))).toBe(true)
    expect(await pathExists(resolve(caller, "reports"))).toBe(false)
  })

  it("diffs the revisions of the repository it names", async () => {
    const { app, caller } = await appBesideCaller()
    await writeFileAt(app, ".gitignore", ".aburi/\n")
    await initRepository(app)
    await commitAll(app, "base")
    await writeFileAt(app, "src/b.ts", "export function beta() { return 2 }\n")

    const run = await runCliIn(caller, ["--cwd", app, "diff", "main..HEAD"])

    expect(run.code).toBe(EXIT.SUCCESS)
    const diff = JSON.parse(await readFile(defaultOutput(app, DIFF_JSON_FILENAME), "utf8")) as {
      summary: { added: number }
    }
    expect(diff.summary.added).toBe(1)
  })

  it.each([
    ["does not exist", (root: string) => resolve(root, "missing")],
    ["is not a directory", (root: string) => resolve(root, "app", "package.json")],
    ["does not exist", (root: string) => resolve(root, "app", "package.json", "below")],
  ])("exits 2 before anything is read or written when the directory %s", async (fault, pathIn) => {
    const { caller } = await appBesideCaller()
    const directory = pathIn(workspace.root)

    const run = await runCliIn(caller, ["--cwd", directory, "scan"])

    expect(run.code).toBe(EXIT.INPUT_ERROR)
    expect(run.stderr).toContain(`--cwd ${directory} ${fault}.`)
    expect(await pathExists(defaultOutput(caller))).toBe(false)
  })

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "exits 2 for a directory it may not enter",
    async () => {
      const { app, caller } = await appBesideCaller()
      await chmod(app, 0o000)

      const run = await runCliIn(caller, ["--cwd", app, "scan"]).finally(() => chmod(app, 0o700))

      expect(run.code).toBe(EXIT.INPUT_ERROR)
      expect(run.stderr).toContain(`--cwd ${app} cannot be read: `)
    },
  )

  it.each([
    [
      ["--cwd", "", "scan"],
      "error: option '--cwd <path>' argument '' is invalid. a path must not be empty",
    ],
    [
      ["--cwd", "a", "--cwd", "b", "scan"],
      '--cwd is given more than once ("a", then "b"): pass one',
    ],
  ])("refuses %j at exit 2", async (argv, message) => {
    const { caller } = await appBesideCaller()

    const run = await runCliIn(caller, argv)

    expect(run.code).toBe(EXIT.INPUT_ERROR)
    expect(run.stderr).toContain(message)
  })
})
