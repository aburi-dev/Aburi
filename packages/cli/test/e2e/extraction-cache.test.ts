import { existsSync } from "node:fs"
import { mkdir, rm, utimes } from "node:fs/promises"
import { join } from "node:path"
import { commitAll, gitTestEnv, initRepository, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { CACHE_DIRNAME, EXIT, extractionCacheDir, IR_JSON_FILENAME } from "../../src"
import { artefactsIn, listTree, writeConfig, writeFileAt } from "../workspace"
import { removeWorktreeTempDirs, runBin, useBuiltBin } from "./bin"

const workspace = useScratchWorkspace("extraction-cache")

useBuiltBin()

const out = (): string => join(workspace.root, "out")
const cacheDir = (): string => extractionCacheDir(out())

/** The debug line each scan ends its extraction with when it keeps the cache. */
const TAKEN = /^debug: scan: (\d+ of \d+) files came from the extraction cache at (.*)\n$/
/** The debug line saying what a scan extracts on, which names the memory free at the time. */
const SIZING = /^debug: scan: extracting on /

const CONTROLLER = [
  'import { Controller, Get } from "@app/common"',
  '@Controller("users")',
  "export class UsersController {",
  "  @Get() list() { return [] }",
  "}",
  "",
].join("\n")

beforeEach(async () => {
  await writeConfig(workspace.root, {
    languages: ["lang-typescript"],
    frameworks: ["framework-nestjs"],
    output: { dir: "out" },
  })
  const files: Record<string, string> = {
    "package.json": '{"name":"api","private":true}\n',
    ".gitignore": "out/\n",
    "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@app/*": ["./libs/*/src"] } } }),
    "libs/common/src/index.ts": 'export { Controller, Get } from "@nestjs/common"\n',
    "src/users.controller.ts": CONTROLLER,
    "src/orders.controller.ts": CONTROLLER.replace("@app/common", "@nestjs/common")
      .replace('"users"', '"orders"')
      .replace("UsersController", "OrdersController"),
    "src/billing.ts": "export function total(cents: number[]): number { return cents.length }\n",
    "src/health.ts": "export function healthy(): boolean { return true }\n",
  }
  for (const [path, content] of Object.entries(files))
    await writeFileAt(workspace.root, path, content)
  return () => removeWorktreeTempDirs(workspace.root)
})

interface Outcome {
  code: number | null
  stdout: string
  stderr: string[]
  written: Record<string, string>
}

interface Run {
  outcome: Outcome
  /** What each scan of the run says it took from the cache, and where it says the cache is. */
  taken: { files: string; at: string }[]
}

async function ran(argv: readonly string[], logLevel = "debug"): Promise<Run> {
  const run = await runBin(
    workspace.root,
    ["--log-level", logLevel, ...argv],
    gitTestEnv(workspace.root),
  )
  const lines = run.stderr.split(/(?<=\n)/)
  const written = existsSync(out()) ? await artefactsIn(out()) : {}
  return {
    outcome: {
      code: run.code,
      stdout: run.stdout,
      stderr: lines.filter((line) => !TAKEN.test(line) && !SIZING.test(line)),
      written,
    },
    taken: lines.flatMap((line) => {
      const said = TAKEN.exec(line)
      return said === null ? [] : [{ files: said[1] ?? "", at: said[2] ?? "" }]
    }),
  }
}

/** A run with `--no-cache`, which leaves the cache as it found it, and makes none. */
async function uncached(argv: readonly string[]): Promise<Outcome> {
  const cache = join(out(), CACHE_DIRNAME)
  const entries = async () => (existsSync(cache) ? await listTree(cache) : null)
  const before = await entries()
  const run = await ran([...argv, "--no-cache"])
  expect(run.taken).toEqual([])
  expect(await entries()).toEqual(before)
  return run.outcome
}

function taken(...files: string[]): { files: string; at: string }[] {
  return files.map((count) => ({ files: count, at: cacheDir() }))
}

const WEEK_AND_A_DAY_MS = 8 * 24 * 60 * 60 * 1000

/** Dates everything under the cache as last written or taken more than a week ago. */
async function ageCache(): Promise<void> {
  const then = new Date(Date.now() - WEEK_AND_A_DAY_MS)
  for (const path of await listTree(cacheDir())) await utimes(join(cacheDir(), path), then, then)
}

describe("aburi scan, keeping the extraction cache", () => {
  it.each([
    ["on the main thread", "1"],
    ["on parser workers", "2"],
  ])(
    "takes every file from it the second time, and writes, prints and exits as a scan without it, %s",
    async (_case, concurrency) => {
      const argv = ["scan", "--concurrency", concurrency]
      const without = await uncached(argv)
      const first = await ran(argv)
      const second = await ran(argv)

      expect(without.code).toBe(EXIT.SUCCESS)
      expect(first.outcome).toEqual(without)
      expect(first.taken).toEqual(taken("0 of 5"))
      expect(second.outcome).toEqual(without)
      expect(second.taken).toEqual(taken("5 of 5"))
    },
  )

  it.each<[string, () => Promise<void>, string]>([
    [
      "the barrel a controller's decorators are imported through",
      async () => {
        await writeFileAt(
          workspace.root,
          "libs/common/src/index.ts",
          'export { Controller, Get } from "./decorators"\n',
        )
        await writeFileAt(
          workspace.root,
          "libs/common/src/decorators.ts",
          "export function Controller(_path: string) { return (_target: unknown) => {} }\nexport function Get() { return (_target: unknown, _key: string) => {} }\n",
        )
      },
      "3 of 6",
    ],
    [
      "the tsconfig path that import leads through",
      () =>
        writeFileAt(
          workspace.root,
          "tsconfig.json",
          JSON.stringify({ compilerOptions: { paths: { "@app/*": ["./vendor/*/src"] } } }),
        ),
      "4 of 5",
    ],
  ])(
    "extracts again the files an edit to %s reaches, and takes the rest",
    async (_case, edit, expected) => {
      const before = await ran(["scan"])
      await edit()
      const without = await uncached(["scan"])
      const after = await ran(["scan"])

      expect(without.written[IR_JSON_FILENAME]).not.toEqual(
        before.outcome.written[IR_JSON_FILENAME],
      )
      expect(after.outcome).toEqual(without)
      expect(after.taken).toEqual(taken(expected))
    },
  )

  it.each([
    ["on the main thread", "1"],
    ["on parser workers", "2"],
  ])("warns once and goes on when the cache cannot be written, %s", async (_case, concurrency) => {
    const argv = ["scan", "--concurrency", concurrency]
    const without = (await ran([...argv, "--no-cache"], "warn")).outcome
    await writeFileAt(out(), CACHE_DIRNAME, "not a directory\n")
    const run = await ran(argv, "warn")

    // The code is the file system's to choose: ENOTDIR, or ENOENT on Windows.
    const said = run.outcome.stderr.map((line) => line.replace(/\(E[A-Z]+\)/, "(<code>)"))

    expect(without).toMatchObject({ code: EXIT.SUCCESS, stderr: [""] })
    expect({ ...run.outcome, stderr: said }).toEqual({
      ...without,
      stderr: [
        `warn: The extraction cache at ${cacheDir()} could not be written (<code>), so a later scan extracts these files again.\n`,
      ],
    })
  })
})

describe("aburi scan, pruning the extraction cache", () => {
  it("removes the entry of a file no scan has taken for a week, and says so at debug level", async () => {
    await ran(["scan"])
    await writeFileAt(
      workspace.root,
      "src/health.ts",
      "export function healthy(): boolean { return false }\n",
    )
    await ageCache()

    const run = await ran(["scan"])

    expect(run.outcome.code).toBe(EXIT.SUCCESS)
    expect(run.taken).toEqual(taken("4 of 5"))
    expect(run.outcome.stderr).toContain(
      `debug: scan: removed 1 unused entries from ${cacheDir()}\n`,
    )
  })

  it("says at debug level that it could not prune, and exits as the scan does", async () => {
    await ran(["scan"])
    await rm(join(cacheDir(), ".pruned"))
    await mkdir(join(cacheDir(), ".pruned"))
    await ageCache()

    const run = await ran(["scan"])

    expect(run.outcome.code).toBe(EXIT.SUCCESS)
    const said = `debug: scan: could not prune the extraction cache at ${cacheDir()}: `
    expect(run.outcome.stderr.filter((line) => line.startsWith(said))).toHaveLength(1)
  })
})

describe("aburi scan, with a plugin whose code it cannot identify", () => {
  it("keeps no extraction cache, and says why at debug level", async () => {
    const plugin = `data:text/javascript,${encodeURIComponent(
      "export default { manifest: { name: 'framework-inline', version: '1.0.0', type: 'framework', engines: { aburi: '*' }, provides: { effects: [], effectPrefixes: [], extKinds: [], extKindPrefixes: [], frameworks: [], derivedByPrefixes: [] } }, classifySymbol: () => null }",
    )}`
    await writeConfig(workspace.root, {
      languages: ["lang-typescript"],
      frameworks: ["framework-nestjs", plugin],
      output: { dir: "out" },
    })

    const run = await ran(["scan"])

    expect(run.outcome.code).toBe(EXIT.SUCCESS)
    expect(run.taken).toEqual([])
    expect(run.outcome.stderr).toContain(
      "debug: scan: no extraction cache, as plugin framework-inline was not loaded from a file whose code can be identified\n",
    )
    expect(existsSync(join(out(), CACHE_DIRNAME))).toBe(false)
  })
})

describe("aburi diff <base>..<head>, keeping the extraction cache", () => {
  beforeEach(async () => {
    await initRepository(workspace.root)
    await commitAll(workspace.root, "c1")
    await writeFileAt(
      workspace.root,
      "src/billing.ts",
      "export function total(cents: number[]): number { return cents.reduce((a, b) => a + b, 0) }\n",
    )
    await writeFileAt(workspace.root, "src/refunds.ts", "export function refund(): void {}\n")
    await commitAll(workspace.root, "c2")
  })

  it.each(["--parallel-scans", "--no-parallel-scans"])(
    "takes every file of both scans from the one under its output directory the second time, %s",
    async (together) => {
      const argv = ["diff", "main~1..main", "--format", "both", together]
      const without = await uncached(argv)
      const first = await ran(argv)
      const second = await ran(argv)

      expect(without.code).toBe(EXIT.SUCCESS)
      expect(first.outcome).toEqual(without)
      expect(second.outcome).toEqual(without)
      expect(second.taken.toSorted((a, b) => a.files.localeCompare(b.files))).toEqual(
        taken("5 of 5", "6 of 6"),
      )
    },
  )

  it("takes for the base what the head's scan kept for the files the two share", async () => {
    const argv = ["diff", "main~1..main", "--no-parallel-scans"]
    await ran(["scan"])
    const run = await ran(argv)

    expect(run.outcome).toEqual(await uncached(argv))
    expect(run.taken).toEqual(taken("4 of 5", "6 of 6"))
  })
})

describe("aburi explain, keeping the extraction cache", () => {
  it("takes every file from it when it scans again", async () => {
    const argv = ["explain", "ts:src/users.controller.ts#UsersController"]
    const without = await uncached(argv)
    await rm(join(out(), IR_JSON_FILENAME))
    const first = await ran(argv)
    await rm(join(out(), IR_JSON_FILENAME))
    const second = await ran(argv)

    expect(without.code).toBe(EXIT.SUCCESS)
    expect(without.stdout).toContain("# `UsersController` *(class)*")
    expect(first.outcome).toEqual(without)
    expect(second.outcome).toEqual(without)
    expect(second.taken).toEqual(taken("5 of 5"))
  })
})
