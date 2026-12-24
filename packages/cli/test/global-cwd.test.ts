import { chmod, mkdir, readFile, symlink } from "node:fs/promises"
import { resolve } from "node:path"
import { commitAll, initRepository, linkDirectory, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { DEFAULT_OUTPUT_DIRNAME, DIFF_JSON_FILENAME, EXIT, IR_JSON_FILENAME } from "../src"
import { pathExists } from "../src/fs-probe"
import { runCliIn } from "./run-cli"
import {
  defaultOutput,
  filesUnder,
  TYPESCRIPT,
  writeConfig,
  writeEarlierReports,
  writeFileAt,
  writePackageJson,
  writeTypeScriptWorkspace,
} from "./workspace"

const workspace = useScratchWorkspace("global-cwd")

/**
 * A workspace at `<root>/app` whose config ignores `src/skipped.ts`, and beside it a caller that
 * is one too, so a run that scanned where it was started would succeed there.
 */
async function appBesideCaller(): Promise<{ app: string; caller: string }> {
  const app = resolve(workspace.root, "app")
  const caller = resolve(workspace.root, "caller")
  await writePackageJson(app, { name: "app", private: true })
  await writeConfig(app, { ...TYPESCRIPT, ignore: ["src/skipped.ts"] })
  await writeFileAt(app, "src/a.ts", "export function alpha() { return 1 }\n")
  await writeFileAt(app, "src/skipped.ts", "export function skipped() { return 2 }\n")
  await writeTypeScriptWorkspace(caller, "caller")
  return { app, caller }
}

const symbolNames = async (path: string): Promise<string[]> =>
  (JSON.parse(await readFile(path, "utf8")) as IR).symbols.map((symbol) => symbol.name).sort()

describe("aburi --cwd", () => {
  it.each([
    ["before the command, absolute", (app: string) => ["--cwd", app, "scan"]],
    ["after the command, absolute", (app: string) => ["scan", "--cwd", app]],
    ["relative to where it was started", () => ["--cwd", "../app", "scan"]],
    ["as --cwd=", () => ["scan", "--cwd=../app"]],
  ])("scans the workspace it names with the config found there, written %s", async (_, argv) => {
    const { app, caller } = await appBesideCaller()

    const run = await runCliIn(caller, argv(app))

    expect(run.code).toBe(EXIT.SUCCESS)
    expect(await symbolNames(defaultOutput(app, IR_JSON_FILENAME))).toEqual(["alpha"])
    expect(await pathExists(defaultOutput(caller))).toBe(false)
  })

  it.each([
    ["--config custom.json", ["--config", "custom.json"], {}],
    ["ABURI_CONFIG=custom.json", [], { ABURI_CONFIG: "custom.json" }],
  ])("reads a relative %s against the directory it names", async (_, flags, env) => {
    const { app, caller } = await appBesideCaller()
    await writeConfig(app, { ...TYPESCRIPT, ignore: ["src/a.ts"] }, "custom.json")
    await writeConfig(caller, TYPESCRIPT, "custom.json")

    const run = await runCliIn(caller, ["--cwd", "../app", "scan", ...flags], env)

    expect(run.code).toBe(EXIT.SUCCESS)
    expect(await symbolNames(defaultOutput(app, IR_JSON_FILENAME))).toEqual(["skipped"])
  })

  it("reads a relative path in another option against the directory it names", async () => {
    const { app, caller } = await appBesideCaller()

    const run = await runCliIn(caller, ["--cwd", app, "scan", "--output-dir", "reports"])

    expect(run.code).toBe(EXIT.SUCCESS)
    expect(await pathExists(resolve(app, "reports", IR_JSON_FILENAME))).toBe(true)
    expect(await pathExists(resolve(caller, "reports"))).toBe(false)
  })

  it("walks up from where a link leads, as a run started there through the link does", async () => {
    const monorepo = resolve(workspace.root, "monorepo")
    await writeFileAt(monorepo, "pnpm-workspace.yaml", "packages:\n  - 'pkgs/*'\n")
    await writePackageJson(monorepo, { name: "monorepo", private: true })
    await writeConfig(monorepo, TYPESCRIPT)
    const app = resolve(monorepo, "pkgs", "app")
    await writePackageJson(app, { name: "app" })
    await writeFileAt(app, "src/a.ts", "export function alpha() { return 1 }\n")
    const link = resolve(workspace.root, "app-link")
    await linkDirectory(app, link)

    const run = await runCliIn(workspace.root, ["--cwd", link, "scan"])

    expect(run.code).toBe(EXIT.SUCCESS)
    expect(await symbolNames(defaultOutput(app, IR_JSON_FILENAME))).toEqual(["alpha"])
  })

  it.each([
    ["before the refspec", (app: string) => ["--cwd", app, "diff", "main..HEAD"]],
    ["after the refspec, relative", () => ["diff", "main..HEAD", "--cwd", "../app"]],
  ])("diffs the revisions of the repository it names, written %s", async (_, argv) => {
    const { app, caller } = await appBesideCaller()
    await writeFileAt(app, ".gitignore", ".aburi/\n")
    await initRepository(app)
    await commitAll(app, "base")
    await writeFileAt(app, "src/b.ts", "export function beta() { return 2 }\n")

    const run = await runCliIn(caller, argv(app))

    expect(run.code).toBe(EXIT.SUCCESS)
    const diff = JSON.parse(await readFile(defaultOutput(app, DIFF_JSON_FILENAME), "utf8")) as {
      summary: { added: number }
    }
    expect(diff.summary.added).toBe(1)
  })

  it("writes the config aburi init makes in the directory it names", async () => {
    const fresh = resolve(workspace.root, "fresh")
    const caller = resolve(workspace.root, "caller")
    await writePackageJson(fresh, { name: "fresh", private: true })
    await writeFileAt(fresh, "src/a.ts", "export function alpha() { return 1 }\n")
    await mkdir(caller, { recursive: true })

    const run = await runCliIn(caller, ["init", "--cwd", "../fresh"])

    expect(run.code).toBe(EXIT.SUCCESS)
    expect(await pathExists(resolve(fresh, "aburi.json"))).toBe(true)
    expect(await pathExists(resolve(caller, "aburi.json"))).toBe(false)
  })

  it("reads the config of the directory it names for a vocab subcommand", async () => {
    const { app, caller } = await appBesideCaller()
    await writeConfig(caller, { languages: [] })

    const run = await runCliIn(caller, ["vocab", "--cwd", app, "list"])

    expect(run.code).toBe(EXIT.SUCCESS)
    expect(run.stdout).toMatch(
      /^ {2}lang-typescript {2}\S+ {2}lang {2}languages "lang-typescript"$/m,
    )
  })

  it("checks the config of the directory it names for aburi doctor", async () => {
    const { app, caller } = await appBesideCaller()
    await writeConfig(caller, { languages: [] })

    const run = await runCliIn(caller, ["doctor", "--cwd", app])

    expect(run.code).toBe(EXIT.SUCCESS)
    expect(run.stdout).toMatch(/^pass {2}plugin /m)
  })

  it("is listed among a command's global options, and not checked for --help", async () => {
    const { caller } = await appBesideCaller()

    const run = await runCliIn(caller, ["--cwd", "../missing", "scan", "--help"])

    expect(run.code).toBe(EXIT.SUCCESS)
    expect(run.stdout.slice(run.stdout.indexOf("Global Options:"))).toMatch(/\n {2}--cwd <path> /)
  })

  it.each([
    ["a missing directory", "does not exist", (root: string) => resolve(root, "missing")],
    ["a relative missing one, resolved", "does not exist", () => "../missing"],
    ["a file", "is not a directory", (root: string) => resolve(root, "app", "package.json")],
    [
      "a path under a file",
      "does not exist",
      (root: string) => resolve(root, "app", "package.json", "below"),
    ],
  ])("exits 2 for %s, writing and removing nothing", async (_, fault, pathIn) => {
    const { caller } = await appBesideCaller()
    await writeEarlierReports(caller, [".", DEFAULT_OUTPUT_DIRNAME])
    const before = await filesUnder(caller)

    const run = await runCliIn(caller, ["--cwd", pathIn(workspace.root), "scan"])

    expect(run.code).toBe(EXIT.INPUT_ERROR)
    expect(run.stderr).toBe(`--cwd ${resolve(caller, pathIn(workspace.root))} ${fault}.\n`)
    expect(run.stdout).toBe("")
    expect(await filesUnder(caller)).toEqual(before)
  })

  it.skipIf(process.platform === "win32").each([
    ["a link that leads back to itself", "ELOOP", "loop", true],
    ["a name longer than the filesystem allows", "ENAMETOOLONG", "x".repeat(300), false],
  ])("exits 2 for %s", async (_, code, name, looped) => {
    const { caller } = await appBesideCaller()
    const path = resolve(workspace.root, name)
    if (looped) await symlink(path, path)

    const run = await runCliIn(caller, ["--cwd", path, "scan"])

    expect(run.code).toBe(EXIT.INPUT_ERROR)
    expect(run.stderr).toBe(`--cwd ${path} cannot be read (${code}).\n`)
    expect(await pathExists(defaultOutput(caller))).toBe(false)
  })

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0).each([
    ["neither list nor enter", 0o000],
    ["enter but not list", 0o300],
    ["list but not enter", 0o600],
  ])("exits 2 for a directory it may %s, writing nothing", async (_, mode) => {
    const { app, caller } = await appBesideCaller()
    const before = await filesUnder(caller)
    await chmod(app, mode)

    const run = await runCliIn(caller, ["--cwd", app, "scan"]).finally(() => chmod(app, 0o700))

    expect(run.code).toBe(EXIT.INPUT_ERROR)
    expect(run.stderr).toBe(`--cwd ${app} cannot be read (EACCES).\n`)
    expect(await filesUnder(caller)).toEqual(before)
    expect(await pathExists(defaultOutput(app))).toBe(false)
  })
})
