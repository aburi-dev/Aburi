import { mkdir, rm, symlink } from "node:fs/promises"
import { resolve } from "node:path"
import {
  commitAll,
  errorFrom,
  git,
  initRepository,
  recordingLogger,
  shortCommit,
  useScratchWorkspace,
} from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { CliError, type DiffOptions, EXIT, formatTriggered, runDiff } from "../src"
import { documentWith, symbolFor } from "./ir-documents"
import { runCliIn } from "./run-cli"
import {
  filesUnder,
  TYPESCRIPT,
  writeConfig,
  writeEarlierReports,
  writeFileAt,
  writeIRs,
} from "./workspace"

const workspace = useScratchWorkspace("diff-gate")
const elsewhere = useScratchWorkspace("diff-gate-elsewhere")

const SOURCE = "export function alpha() { return 1 }\nexport function beta() { return 2 }\n"
const BETA_GONE = "export function alpha() { return 1 }\n"

const gated = (failOn: string[], failOnScope?: string[]) => ({
  ...TYPESCRIPT,
  diff: { failOn, ...(failOnScope === undefined ? {} : { failOnScope }) },
})

/** A repository whose `main` holds `config` and two functions, and a working tree without one. */
async function removingBeta(config: Record<string, unknown> | null, name = "aburi.json") {
  const root = workspace.root
  await initRepository(root)
  await writeFileAt(root, "package.json", '{ "name": "app" }\n')
  await writeFileAt(root, "src/a.ts", SOURCE)
  if (config !== null) await writeConfig(root, config, name)
  await commitAll(root, "base")
  await writeFileAt(root, "src/a.ts", BETA_GONE)
}

async function gate(options: DiffOptions = {}) {
  const cwd = options.cwd ?? workspace.root
  const log = recordingLogger()
  const report = await runDiff({
    refSpec: "main..HEAD",
    outputDir: resolve(workspace.root, "out"),
    warn: log.warn,
    ...options,
    cwd,
  })
  const { triggered, exitCode } = report
  return {
    exitCode,
    said: triggered === null ? null : formatTriggered(triggered).split("\n")[0],
    warnings: log.warnings,
  }
}

const HELD_TO_BASE =
  "⚠ The diff.failOn and diff.failOnScope this diff is held to are those of main:aburi.json; aburi.json writes them otherwise, which applies once a base holds it."

describe("the gate a ref diff takes from the config", () => {
  it("is what the config writes, read where no --fail-on is given", async () => {
    await removingBeta(gated(["changed", "removed"]))
    expect(await gate()).toEqual({
      exitCode: EXIT.GATE,
      said: "diff.failOn removed (main:aburi.json) tripped (observed: 1 removed)",
      warnings: [],
    })
  })

  it("is none where no config writes one", async () => {
    await removingBeta(TYPESCRIPT)
    expect(await gate()).toEqual({ exitCode: EXIT.SUCCESS, said: null, warnings: [] })
  })

  it.each<[string, Record<string, unknown>]>([
    ["drops the gate", TYPESCRIPT],
    ["loosens a clause", gated(["removed:>10"])],
    ["narrows the scope", gated(["removed"], ["exported"])],
  ])("holds against a head that %s", async (_, config) => {
    await removingBeta(gated(["removed"]))
    await writeConfig(workspace.root, config)
    expect(await gate()).toEqual({
      exitCode: EXIT.GATE,
      said: "diff.failOn removed (main:aburi.json) tripped (observed: 1 removed)",
      warnings: [HELD_TO_BASE],
    })
  })

  it("holds against a head that moves its config to a name discovery takes first", async () => {
    await removingBeta(gated(["removed"]), "aburi.jsonc")
    await rm(resolve(workspace.root, "aburi.jsonc"))
    await writeConfig(workspace.root, TYPESCRIPT)
    const { exitCode, said, warnings } = await gate()
    expect(exitCode).toBe(EXIT.GATE)
    expect(said).toBe("diff.failOn removed (main:aburi.jsonc) tripped (observed: 1 removed)")
    expect(warnings).toEqual([HELD_TO_BASE.replace("main:aburi.json;", "main:aburi.jsonc;")])
  })

  it.each<[string, Record<string, unknown> | null]>([
    ["holds a config that writes none", TYPESCRIPT],
    ["holds no config", null],
  ])("is the head's where the base revision %s", async (_, config) => {
    await removingBeta(config)
    await writeConfig(workspace.root, gated(["removed"]))
    expect(await gate()).toEqual({
      exitCode: EXIT.GATE,
      said: "diff.failOn removed (aburi.json) tripped (observed: 1 removed)",
      warnings: [],
    })
  })

  it("is read from the base's commit where the diff is taken from a merge base", async () => {
    await removingBeta(gated(["removed"]))
    const root = workspace.root
    await git(["switch", "-c", "topic"], root)
    await commitAll(root, "beta gone")
    await git(["switch", "main"], root)
    await writeConfig(root, TYPESCRIPT)
    await commitAll(root, "ungated")
    const at = await shortCommit(root, "topic~1")
    const { exitCode, said } = await gate({ refSpec: "main...topic" })
    expect(exitCode).toBe(EXIT.GATE)
    expect(said).toBe(`diff.failOn removed (${at}:aburi.json) tripped (observed: 1 removed)`)
  })

  it("is found above the directory the diff runs in, as discovery finds a config", async () => {
    await removingBeta(gated(["removed"]))
    const packageDirectory = resolve(workspace.root, "src")
    const { said } = await gate({ cwd: packageDirectory })
    expect(said).toBe("diff.failOn removed (main:aburi.json) tripped (observed: 1 removed)")
  })

  it("is read from the base's copy of the file --config names", async () => {
    await removingBeta(gated(["removed"]), "ci/strict.json")
    await writeConfig(workspace.root, TYPESCRIPT, "ci/strict.json")
    const { said } = await gate({ configPath: "ci/strict.json" })
    expect(said).toBe("diff.failOn removed (main:ci/strict.json) tripped (observed: 1 removed)")
  })

  it("is that of a --config file outside the repository, which every revision shares", async () => {
    await removingBeta(TYPESCRIPT)
    await writeConfig(elsewhere.root, gated(["removed"]))
    const outside = resolve(elsewhere.root, "aburi.json")
    const { exitCode, warnings } = await gate({ configPath: outside })
    expect({ exitCode, warnings }).toEqual({ exitCode: EXIT.GATE, warnings: [] })
  })

  it.each<[string, () => Promise<void>, string]>([
    [
      "does not parse",
      () => writeFileAt(workspace.root, "aburi.json", "{"),
      "Config at main:aburi.json",
    ],
    [
      "is a symbolic link",
      async () => {
        await mkdir(resolve(workspace.root, "ci"))
        await writeConfig(workspace.root, TYPESCRIPT, "ci/aburi.json")
        await symlink("ci/aburi.json", resolve(workspace.root, "aburi.json"))
      },
      "main holds aburi.json as a symbolic link",
    ],
    [
      "writes a clause that is none",
      () => writeConfig(workspace.root, gated(["bogus"])),
      '/diff/failOn/0 "bogus" is invalid: unknown token "bogus"',
    ],
  ])("is the head's, with a warning, where the base's config %s", async (_, write, reason) => {
    const root = workspace.root
    await initRepository(root)
    await writeFileAt(root, "package.json", '{ "name": "app" }\n')
    await writeFileAt(root, "src/a.ts", SOURCE)
    await write()
    await commitAll(root, "base")
    await writeFileAt(root, "src/a.ts", BETA_GONE)
    await rm(resolve(root, "aburi.json"))
    await writeConfig(root, gated(["removed"]))
    const { exitCode, said, warnings } = await gate()
    expect(exitCode).toBe(EXIT.GATE)
    expect(said).toBe("diff.failOn removed (aburi.json) tripped (observed: 1 removed)")
    expect(warnings).toEqual([
      expect.stringMatching(/^⚠ The gate of the base revision could not be read \(/),
    ])
    expect(warnings[0]).toContain(reason)
    expect(warnings[0]).toContain("so this diff is held to the one aburi.json writes.")
  })
})

describe("the flags beside a configured gate", () => {
  it("replaces the config's clauses by --fail-on", async () => {
    await removingBeta(gated(["removed"]))
    expect(await gate({ failOn: "changed" })).toEqual({
      exitCode: EXIT.SUCCESS,
      said: null,
      warnings: [],
    })
  })

  it("keeps the base's scope beside --fail-on", async () => {
    await removingBeta(gated(["added"], ["non-test"]))
    const { said } = await gate({ failOn: "removed" })
    expect(said).toBe("--fail-on removed tripped (observed: 1 removed outside test files)")
  })

  it("keeps a scope the head adds from narrowing --fail-on, and says so", async () => {
    await removingBeta(TYPESCRIPT)
    await writeConfig(workspace.root, {
      ...TYPESCRIPT,
      diff: { failOnScope: ["exported"] },
    })
    const { said, warnings } = await gate({ failOn: "removed" })
    expect(said).toBe("--fail-on removed tripped (observed: 1 removed)")
    expect(warnings).toEqual([HELD_TO_BASE])
  })

  it("replaces the config's scope by --fail-on-scope", async () => {
    await removingBeta(gated(["removed"], ["exported"]))
    const { said } = await gate({ failOnScope: { nonTest: true, exported: false } })
    expect(said).toBe(
      "diff.failOn removed (main:aburi.json) tripped (observed: 1 removed outside test files)",
    )
  })
})

describe("the gate a diff of two IR files takes from the config", () => {
  const ALPHA = symbolFor("ts:src/a.ts#alpha")
  const BETA = symbolFor("ts:src/a.ts#beta")

  beforeEach(async () => {
    await writeIRs(
      workspace.root,
      documentWith({ symbols: [ALPHA, BETA] }),
      documentWith({ symbols: [ALPHA] }),
    )
  })

  it("is the working tree's", async () => {
    await writeConfig(workspace.root, gated(["removed"]))
    const { code, stderr } = await runCliIn(workspace.root, [
      "diff",
      "--base",
      "./base.json",
      "--head",
      "./head.json",
    ])
    expect(code).toBe(EXIT.GATE)
    expect(stderr).toContain(
      "diff.failOn removed (aburi.json) tripped (observed: 1 removed)\n  ts:src/a.ts#beta\n",
    )
  })

  it.each([
    [["bogus"], '/diff/failOn/0 "bogus" is invalid: unknown token "bogus"'],
    [["removed", "changed:5"], '/diff/failOn/1 "changed:5" is invalid: threshold must use'],
  ])(
    "refuses %j at exit 2, naming the entry at fault, before it reads either IR or removes an earlier report",
    async (failOn, reason) => {
      await writeConfig(workspace.root, gated(failOn))
      await writeEarlierReports(workspace.root, [".aburi"])
      const earlier = await filesUnder(workspace.root)
      const { code, stderr } = await runCliIn(workspace.root, [
        "diff",
        "--base",
        "./missing.json",
        "--head",
        "./also.json",
      ])
      expect(code).toBe(EXIT.INPUT_ERROR)
      expect(stderr).toContain("Failed to load Aburi config: Config at ")
      expect(stderr).toContain(reason)
      expect(await filesUnder(workspace.root)).toEqual(earlier)
    },
  )

  it("refuses a clause no --fail-on takes though one is given in its place", async () => {
    await writeConfig(workspace.root, gated(["bogus"]))
    const caught = await errorFrom(CliError, () =>
      runDiff({
        cwd: workspace.root,
        base: "./base.json",
        head: "./head.json",
        failOn: "removed",
        warn: () => {},
      }),
    )
    expect(caught.code).toBe("config-error")
  })
})

it("reads each entry of the list as a value of --fail-on, commas and all", async () => {
  await removingBeta(gated(["changed, removed:>0"]))
  const { said } = await gate()
  expect(said).toBe("diff.failOn removed:>0 (main:aburi.json) tripped (observed: 1 removed)")
})
