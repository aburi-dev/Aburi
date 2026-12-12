import { readFile, rm } from "node:fs/promises"
import { resolve } from "node:path"
import {
  commitAll,
  errorFrom,
  git,
  initRepository,
  recordingLogger,
  useScratchWorkspace,
} from "@aburi/test-support"
import { CONFIG_SCHEMA_URL, type DiffResult, type Summary } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { CliError, type DiffOptions, EXIT, runDiff, runScan } from "../src"
import { EFFECTS_MANIFEST, pluginModuleSource } from "./plugin-fakes"
import { TYPESCRIPT, writeConfig, writeFileAt, writePackageJson } from "./workspace"

const workspace = useScratchWorkspace("diff-config-pinning")
const elsewhere = useScratchWorkspace("diff-config-pinning-elsewhere")

const NOOP_EFFECTS_PLUGIN = pluginModuleSource(
  { ...EFFECTS_MANIFEST, name: "effects-noop" },
  `  async init() {},
  classify() {
    return null
  },`,
)

const NO_CHANGE = { added: 0, removed: 0, changed: 0, moved: 0, unchanged: 2 }

/**
 * A committed base whose config, at `baseConfig`, ignores `src/b.ts`, and a working tree whose
 * config, at `headConfig`, does not: the two revisions differ in nothing else.
 */
async function revisionsDifferingInConfig(headConfig: string, baseConfig = headConfig) {
  const root = workspace.root
  await initRepository(root)
  await writePackageJson(root, { name: "app" })
  await writeFileAt(root, "src/a.ts", "export function alpha() { return 1 }\n")
  await writeFileAt(root, "src/b.ts", "export function beta() { return 2 }\n")
  await writeConfig(root, { ...TYPESCRIPT, ignore: ["src/b.ts"] }, baseConfig)
  await commitAll(root, "base")
  await rm(resolve(root, baseConfig))
  await writeConfig(root, TYPESCRIPT, headConfig)
}

async function diffWorkingTree(
  options: Pick<DiffOptions, "configPath" | "baseConfig" | "maxBytes"> = {},
) {
  const outputDir = resolve(workspace.root, "out")
  const log = recordingLogger()
  const report = await runDiff({
    cwd: workspace.root,
    refSpec: "main..HEAD",
    outputDir,
    failOn: "added",
    warn: log.warn,
    ...options,
  })
  const diff = JSON.parse(await readFile(report.diffJsonPath ?? "", "utf8")) as DiffResult
  const markdown = await readFile(report.diffMdPath ?? "", "utf8")
  return { report, diff, markdown, summary: diff.summary as Summary, warnings: log.warnings }
}

/** The added `beta` the base scan's ignore leaves out of the base, read as code the branch added. */
const BETA_ADDED = { added: 1, removed: 0, changed: 0, moved: 0, unchanged: 1 }

const configsNote = (base: string, head: string) =>
  `> ℹ **The two sides were scanned with different configs**: the base with \`${base}\`, the head with \`${head}\`. A change below may come from the config rather than the code.`

describe("aburi diff — the base scan reads the head's config", () => {
  it("reports no change when the only difference between the revisions is `ignore`", async () => {
    await revisionsDifferingInConfig("aburi.json")

    const { report, summary, warnings } = await diffWorkingTree()

    expect(summary).toMatchObject(NO_CHANGE)
    expect(report.triggered).toBeNull()
    expect(report.exitCode).toBe(EXIT.SUCCESS)
    expect(warnings).toEqual([])
  })

  it.each([
    ["rather than the base's file at that path", "custom.json"],
    ["where the base has none", "aburi.json"],
  ])("reads the head's `--config` file, %s", async (_, baseConfig) => {
    await revisionsDifferingInConfig("custom.json", baseConfig)

    const { report, summary } = await diffWorkingTree({ configPath: "./custom.json" })

    expect(summary).toMatchObject(NO_CHANGE)
    expect(report.exitCode).toBe(EXIT.SUCCESS)
  })

  it("ignores a base-revision config that discovery would have found first", async () => {
    await revisionsDifferingInConfig("aburi.jsonc", "aburi.json")

    const { report, summary } = await diffWorkingTree()

    expect(summary).toMatchObject(NO_CHANGE)
    expect(report.exitCode).toBe(EXIT.SUCCESS)
  })

  it.each<[string, string, Record<string, string>]>([
    [
      "a relative plugin ref from the head's tree, though the base revision lacks the file",
      "./plugins/noop.mjs",
      { "plugins/noop.mjs": NOOP_EFFECTS_PLUGIN },
    ],
    [
      "a package plugin ref from the head's node_modules, which the base's checkout has none of",
      "@myorg/aburi-noop",
      {
        "node_modules/@myorg/aburi-noop/package.json": JSON.stringify({
          name: "@myorg/aburi-noop",
          type: "module",
          exports: "./index.js",
        }),
        "node_modules/@myorg/aburi-noop/index.js": NOOP_EFFECTS_PLUGIN,
      },
    ],
  ])("loads %s", async (_, ref, files) => {
    await revisionsDifferingInConfig("aburi.json")
    for (const [path, content] of Object.entries(files)) {
      await writeFileAt(workspace.root, path, content)
    }
    await writeConfig(workspace.root, { ...TYPESCRIPT, ignore: ["plugins/**"], effects: [ref] })

    const { report, summary } = await diffWorkingTree()

    expect(summary).toMatchObject(NO_CHANGE)
    expect(report.exitCode).toBe(EXIT.SUCCESS)
  })
})

describe("a pinned config replaces discovery rather than seeding it", () => {
  it("autodetects when told to, even standing in a directory that has a config", async () => {
    await writeConfig(workspace.root, TYPESCRIPT)

    await expect(
      runScan({
        cwd: workspace.root,
        pinnedConfig: { kind: "autodetect" },
        outputDir: resolve(workspace.root, "out"),
        format: "json",
      }),
    ).rejects.toThrow(/no aburi.json was found/)
  })
})

describe("aburi diff --base-config", () => {
  it.each<[string, string, Pick<DiffOptions, "configPath">, string, string]>([
    ["the base revision's own aburi.json", "aburi.json", {}, "main:aburi.json", "aburi.json"],
    [
      "the base revision's own copy of the file --config names",
      "custom.json",
      { configPath: "./custom.json" },
      "main:custom.json",
      "custom.json",
    ],
  ])(
    "scans the base with %s under base, and names both configs",
    async (_, config, options, base, head) => {
      await revisionsDifferingInConfig(config)

      const { report, diff, markdown, summary, warnings } = await diffWorkingTree({
        ...options,
        baseConfig: "base",
      })

      expect(summary).toMatchObject(BETA_ADDED)
      expect(report.exitCode).toBe(EXIT.GATE)
      expect(diff.base.config).toBe(base)
      expect(diff.head.config).toBe(head)
      expect(markdown).toContain(configsNote(base, head))
      expect(warnings).toEqual([])
    },
  )

  it("scans the base with a config file it names, resolved against the working directory", async () => {
    await revisionsDifferingInConfig("aburi.json")
    await writeConfig(workspace.root, { ...TYPESCRIPT, ignore: ["src/b.ts"] }, "configs/base.json")

    const { diff, summary } = await diffWorkingTree({ baseConfig: "configs/base.json" })

    expect(summary).toMatchObject({ ...BETA_ADDED, unchanged: 1 })
    expect([diff.base.config, diff.head.config]).toEqual(["configs/base.json", "aburi.json"])
  })

  it.each<[string, () => Promise<void>, string]>([
    [
      "the base revision's copy, written apart",
      async () => {
        await writeFileAt(
          workspace.root,
          "aburi.json",
          `{\r\n  // the same config\r\n  "$schema": "${CONFIG_SCHEMA_URL}",\r\n  "languages": [ "lang-typescript" ]\r\n}\r\n`,
        )
      },
      "base",
    ],
    [
      "a file holding the head's config",
      async () => {
        await writeConfig(workspace.root, TYPESCRIPT, "configs/same.json")
      },
      "configs/same.json",
    ],
  ])("reads one config, and names none, when it is %s", async (_, write, baseConfig) => {
    await initRepository(workspace.root)
    await writePackageJson(workspace.root, { name: "app" })
    await writeFileAt(workspace.root, "src/a.ts", "export function alpha() { return 1 }\n")
    await writeConfig(workspace.root, TYPESCRIPT)
    await commitAll(workspace.root, "base")
    await write()

    const { diff, markdown } = await diffWorkingTree({ baseConfig })

    expect(diff.summary).toMatchObject({ added: 0, removed: 0, changed: 0 })
    expect([diff.base.config, diff.head.config]).toEqual([undefined, undefined])
    expect(markdown).not.toContain("different configs")
  })

  it("counts the configs' note among what a report cut to nothing still holds", async () => {
    await revisionsDifferingInConfig("aburi.json")

    const { warnings } = await diffWorkingTree({ baseConfig: "base", maxBytes: 10 })

    expect(warnings).toContainEqual(
      expect.stringContaining(
        "every section was dropped and the title, the summary and the configs' note alone exceed it.",
      ),
    )
  })

  it("labels a pluginOptions key that names no loaded plugin by the side whose config has it", async () => {
    await revisionsDifferingInConfig("aburi.json")
    await writeConfig(
      workspace.root,
      {
        ...TYPESCRIPT,
        ignore: ["src/b.ts"],
        pluginOptions: { "effects-nope": {} },
      },
      "configs/base.json",
    )

    const { warnings } = await diffWorkingTree({ baseConfig: "configs/base.json" })

    expect(warnings).toEqual([
      '⚠ base ref "main": pluginOptions["effects-nope"] names no loaded plugin (loaded: lang-typescript).',
    ])
  })

  it("says a base revision's config that does not load is the revision's, by its path there", async () => {
    await initRepository(workspace.root)
    await writePackageJson(workspace.root, { name: "app" })
    await writeFileAt(workspace.root, "src/a.ts", "export function alpha() { return 1 }\n")
    await writeConfig(workspace.root, { ...TYPESCRIPT, strict: "yes" })
    await commitAll(workspace.root, "base")
    await writeConfig(workspace.root, TYPESCRIPT)

    const error = await errorFrom(CliError, () => diffWorkingTree({ baseConfig: "base" }))

    expect(error.code).toBe("config-error")
    expect(error.message).toMatch(/^base ref "main" \([0-9a-f]+\): .*main:aburi\.json/)
  })

  it.each<[string, () => Promise<Pick<DiffOptions, "configPath" | "baseConfig">>, string, RegExp]>([
    [
      "a base revision that holds no copy of the head's config",
      async () => {
        await revisionsDifferingInConfig("custom.json", "aburi.json")
        return { configPath: "./custom.json", baseConfig: "base" }
      },
      "input-error",
      /^The base revision main holds no custom\.json, so --base-config base has no config to read/,
    ],
    [
      "a head config outside the repository",
      async () => {
        await revisionsDifferingInConfig("aburi.json")
        await writeConfig(elsewhere.root, TYPESCRIPT)
        return { configPath: resolve(elsewhere.root, "aburi.json"), baseConfig: "base" }
      },
      "input-error",
      /which is outside the repository/,
    ],
    [
      "a config file that does not parse",
      async () => {
        await revisionsDifferingInConfig("aburi.json")
        await writeFileAt(workspace.root, "configs/base.json", "{ not json")
        return { baseConfig: "configs/base.json" }
      },
      "config-error",
      /configs[\\/]base\.json is not valid JSONC/,
    ],
  ])("refuses %s before checking out either side", async (_, setUp, code, message) => {
    const options = await setUp()

    const error = await errorFrom(CliError, () => diffWorkingTree(options))

    expect(error.code).toBe(code)
    expect(error.message).toMatch(message)
    const worktrees = await git(["worktree", "list", "--porcelain"], workspace.root)
    expect(worktrees.split("\n").filter((line) => line.startsWith("worktree "))).toHaveLength(1)
  })

  it("is refused for IR files, which are not scanned", async () => {
    const error = await errorFrom(CliError, () =>
      runDiff({ cwd: workspace.root, base: "a.json", head: "b.json", baseConfig: "base" }),
    )

    expect(error.code).toBe("input-error")
    expect(error.message).toMatch(/^--base-config names the config the base scan/)
  })
})
