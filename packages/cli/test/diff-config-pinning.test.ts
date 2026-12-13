import { readdir, readFile, rm, symlink } from "node:fs/promises"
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
import { describe, expect, it, vi } from "vitest"
import { CliError, type DiffOptions, EXIT, type GitRunner, runDiff, runScan } from "../src"
import { defaultGitRunner } from "../src/git/runner"
import { EFFECTS_MANIFEST, pluginModuleSource } from "./plugin-fakes"
import { runCliIn } from "./run-cli"
import { TYPESCRIPT, writeConfig, writeFileAt, writePackageJson } from "./workspace"

const workspace = useScratchWorkspace("diff-config-pinning")
const elsewhere = useScratchWorkspace("diff-config-pinning-elsewhere")
const temporary = useScratchWorkspace("diff-config-pinning-tmpdir")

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
  options: Pick<DiffOptions, "configPath" | "baseConfig" | "maxBytes" | "git"> = {},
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

/** A repository on `main` whose one commit holds `src/a.ts`, the no-op plugin and `files`. */
async function committedBase(files: Record<string, string>): Promise<void> {
  await initRepository(workspace.root)
  await writePackageJson(workspace.root, { name: "app" })
  await writeFileAt(workspace.root, "src/a.ts", "export function alpha() { return 1 }\n")
  await writeFileAt(workspace.root, "plugins/noop.mjs", NOOP_EFFECTS_PLUGIN)
  for (const [path, content] of Object.entries(files)) {
    await writeFileAt(workspace.root, path, content)
  }
  await commitAll(workspace.root, "base")
}

const configText = (config: Record<string, unknown>): string =>
  JSON.stringify({ $schema: CONFIG_SCHEMA_URL, ...config })

/** A committed base whose config is `base`, and a working tree whose config is `head`. */
async function revisionsWithConfigs(base: Record<string, unknown>, head: Record<string, unknown>) {
  await committedBase({ "aburi.json": configText(base) })
  await writeConfig(workspace.root, head)
}

/** Each git command `run` asks for, answered by `answer` or by git. */
function recordingGit(answer: (args: readonly string[]) => Promise<never> | null = () => null) {
  const ran: (readonly string[])[] = []
  const runner: GitRunner = {
    run(args, options) {
      ran.push(args)
      return answer(args) ?? defaultGitRunner.run(args, options)
    },
  }
  return { runner, ran }
}

async function shortCommit(ref: string): Promise<string> {
  return (await git(["rev-parse", "--short", ref], workspace.root)).trim()
}

const IGNORING_PLUGINS = { ...TYPESCRIPT, ignore: ["plugins/**"] }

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
    [
      "the base revision's own copy of a --config in a directory",
      "configs/aburi.json",
      { configPath: "./configs/aburi.json" },
      "main:configs/aburi.json",
      "configs/aburi.json",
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
      expect([diff.base.config, diff.head.config]).toEqual([base, head])
      expect(markdown).toContain("different configs")
      expect(warnings).toEqual([])
    },
  )

  it("scans the base with a config file it names, resolved against the working directory", async () => {
    await revisionsDifferingInConfig("aburi.json")
    await writeConfig(workspace.root, { ...TYPESCRIPT, ignore: ["src/b.ts"] }, "configs/base.json")

    const { diff, summary } = await diffWorkingTree({ baseConfig: "configs/base.json" })

    expect(summary).toMatchObject(BETA_ADDED)
    expect([diff.base.config, diff.head.config]).toEqual(["configs/base.json", "aburi.json"])
  })

  it("resolves a config file it names against the directory --cwd names", async () => {
    await revisionsDifferingInConfig("aburi.json")
    await writeConfig(workspace.root, { ...TYPESCRIPT, ignore: ["src/b.ts"] }, "configs/base.json")

    const run = await runCliIn(elsewhere.root, [
      "--cwd",
      workspace.root,
      "diff",
      "main..HEAD",
      "--base-config",
      "configs/base.json",
      "--output-dir",
      "out",
    ])

    expect(run.code).toBe(EXIT.SUCCESS)
    const diff = JSON.parse(
      await readFile(resolve(workspace.root, "out", "diff.json"), "utf8"),
    ) as DiffResult
    expect(diff.summary).toMatchObject(BETA_ADDED)
    expect([diff.base.config, diff.head.config]).toEqual(["configs/base.json", "aburi.json"])
  })

  it.each(["--parallel-scans", "--no-parallel-scans"])(
    "takes the flag from the command line (%s)",
    async (flag) => {
      await revisionsDifferingInConfig("aburi.json")

      const run = await runCliIn(workspace.root, [
        "diff",
        "main..HEAD",
        "--base-config",
        "base",
        "--fail-on",
        "added",
        "--output-dir",
        "out",
        flag,
      ])

      expect(run.code).toBe(EXIT.GATE)
      const diff = JSON.parse(
        await readFile(resolve(workspace.root, "out", "diff.json"), "utf8"),
      ) as DiffResult
      expect(diff.summary).toMatchObject(BETA_ADDED)
      expect([diff.base.config, diff.head.config]).toEqual(["main:aburi.json", "aburi.json"])
    },
  )

  it.each<[string, () => Promise<void>, string]>([
    [
      "the base revision's copy, written apart",
      async () => {
        await writeFileAt(
          workspace.root,
          "aburi.json",
          `\uFEFF{\r\n  // the same config\r\n  "languages": [ "lang-typescript" ],\r\n  "$schema": "${CONFIG_SCHEMA_URL}"\r\n}\r\n`,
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

  it.each<[string, Record<string, unknown>, string[]]>([
    [
      "by the side whose config has it",
      TYPESCRIPT,
      [
        '⚠ base ref "main": pluginOptions["effects-nope"] names no loaded plugin (loaded: lang-typescript).',
      ],
    ],
    [
      "by each side, when both configs have it",
      { ...TYPESCRIPT, pluginOptions: { "effects-nope": {} } },
      [
        '⚠ base ref "main": pluginOptions["effects-nope"] names no loaded plugin (loaded: lang-typescript).',
        '⚠ head (working tree): pluginOptions["effects-nope"] names no loaded plugin (loaded: lang-typescript).',
      ],
    ],
  ])("labels a pluginOptions key that names no loaded plugin %s", async (_, head, said) => {
    await revisionsDifferingInConfig("aburi.json")
    await writeConfig(workspace.root, head)
    await writeConfig(
      workspace.root,
      { ...TYPESCRIPT, ignore: ["src/b.ts"], pluginOptions: { "effects-nope": {} } },
      "configs/base.json",
    )

    const { warnings } = await diffWorkingTree({ baseConfig: "configs/base.json" })

    expect(warnings).toEqual(said)
  })

  it("warns that the two configs load different plugins", async () => {
    await revisionsWithConfigs(IGNORING_PLUGINS, IGNORING_PLUGINS)
    await writeConfig(
      workspace.root,
      { ...IGNORING_PLUGINS, effects: ["./plugins/noop.mjs"] },
      "configs/base.json",
    )

    const { warnings } = await diffWorkingTree({ baseConfig: "configs/base.json" })

    expect(warnings).toEqual([
      expect.stringMatching(
        /^⚠ The base and head IRs were made with different plugins: effects-noop .* only in base\. .* List the same plugins in both configs, or diff without --base-config, which scans both with the head's config\.$/,
      ),
    ])
  })

  it("says a plugin only the base revision's config lists, which does not load, is the revision's", async () => {
    await revisionsWithConfigs(
      { ...IGNORING_PLUGINS, effects: ["effects-missing"] },
      IGNORING_PLUGINS,
    )

    const error = await errorFrom(CliError, () => diffWorkingTree({ baseConfig: "base" }))

    expect(error.message).toMatch(
      new RegExp(`^base ref "main" \\(${await shortCommit("main")}\\): .*effects-missing`),
    )
  })

  it("exits 2 naming a base revision's config that does not parse by its path there", async () => {
    await committedBase({ "aburi.json": "{ not json" })
    await writeConfig(workspace.root, TYPESCRIPT)

    const run = await runCliIn(workspace.root, ["diff", "main..HEAD", "--base-config", "base"])

    expect(run.code).toBe(EXIT.INPUT_ERROR)
    expect(run.stderr).toMatch(
      new RegExp(
        `^base ref "main" \\(${await shortCommit("main")}\\): Failed to load Aburi config: Config at main:aburi\\.json is not valid JSONC`,
      ),
    )
  })

  describe("refuses before checking out either side", () => {
    const refusals: [
      string,
      () => Promise<Pick<DiffOptions, "configPath" | "baseConfig">>,
      string,
      RegExp,
    ][] = [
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
        "a base revision that holds the config's path as a directory",
        async () => {
          await committedBase({ "custom.json/x": "x" })
          await rm(resolve(workspace.root, "custom.json"), { recursive: true })
          await writeConfig(workspace.root, TYPESCRIPT, "custom.json")
          return { configPath: "./custom.json", baseConfig: "base" }
        },
        "input-error",
        /^The base revision main holds custom\.json as a directory, so --base-config base has no config to read/,
      ],
      [
        "a head that reads no config file, under base",
        async () => {
          await revisionsDifferingInConfig("aburi.json")
          await rm(resolve(workspace.root, "aburi.json"))
          return { baseConfig: "base" }
        },
        "input-error",
        /the head reads no config file: name a config file instead\.$/,
      ],
      [
        "a head that reads no config file, and so loads no language plugin, under a config file",
        async () => {
          await revisionsDifferingInConfig("aburi.json")
          await rm(resolve(workspace.root, "aburi.json"))
          await writeConfig(workspace.root, TYPESCRIPT, "configs/base.json")
          return { baseConfig: "configs/base.json" }
        },
        "config-error",
        /^No language plugin is configured \(no aburi\.json was found\)/,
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
      [
        "a base revision's config that does not load, named by the revision and its path there",
        async () => {
          await revisionsWithConfigs({ ...TYPESCRIPT, strict: "yes" }, TYPESCRIPT)
          return { baseConfig: "base" }
        },
        "config-error",
        /^base ref "main" \([0-9a-f]+\): Failed to load Aburi config: .*main:aburi\.json/,
      ],
      [
        "a plugin both configs list that the working tree cannot load, as aburi scan says it",
        async () => {
          await revisionsWithConfigs(
            { ...IGNORING_PLUGINS, ignore: ["src/a.ts"], effects: ["effects-missing"] },
            { ...IGNORING_PLUGINS, effects: ["effects-missing"] },
          )
          return { baseConfig: "base" }
        },
        "plugin-error",
        /^(?!base ref).*effects-missing/,
      ],
    ]

    it.each(refusals)("%s", async (_, setUp, code, message) => {
      const options = await setUp()
      const { runner, ran } = recordingGit()
      vi.stubEnv("TMPDIR", temporary.root)
      vi.stubEnv("TEMP", temporary.root)
      vi.stubEnv("TMP", temporary.root)

      try {
        const error = await errorFrom(CliError, () => diffWorkingTree({ ...options, git: runner }))

        expect(error.code).toBe(code)
        expect(error.message).toMatch(message)
      } finally {
        vi.unstubAllEnvs()
      }
      expect(ran.filter(([command, step]) => command === "worktree" && step === "add")).toEqual([])
      expect(await readdir(temporary.root)).toEqual([])
    })

    it.skipIf(process.platform === "win32")(
      "a base revision that holds the config as a symbolic link",
      async () => {
        await committedBase({ "configs/real.json": configText(TYPESCRIPT) })
        await symlink("configs/real.json", resolve(workspace.root, "aburi.json"))
        await commitAll(workspace.root, "a link")
        await rm(resolve(workspace.root, "aburi.json"))
        await writeConfig(workspace.root, TYPESCRIPT)

        const error = await errorFrom(CliError, () => diffWorkingTree({ baseConfig: "base" }))

        expect(error.code).toBe("input-error")
        expect(error.message).toMatch(
          /^The base revision main holds aburi\.json as a symbolic link, which it does not follow, so --base-config base has no config to read/,
        )
      },
    )

    it("a git that cannot list the base revision, with what git said", async () => {
      await revisionsDifferingInConfig("aburi.json")
      const refusal = new Error("fatal: unable to read tree 0123abcd")
      const { runner } = recordingGit((args) =>
        args[0] === "ls-tree" ? Promise.reject(refusal) : null,
      )

      const error = await errorFrom(CliError, () =>
        diffWorkingTree({ baseConfig: "base", git: runner }),
      )

      expect(error.code).toBe("runtime-error")
      expect(error.message).toBe(
        "git could not list aburi.json in the base revision main: fatal: unable to read tree 0123abcd",
      )
      expect(error.cause).toBe(refusal)
    })
  })

  it("is refused for IR files, which are not scanned", async () => {
    const error = await errorFrom(CliError, () =>
      runDiff({ cwd: workspace.root, base: "a.json", head: "b.json", baseConfig: "base" }),
    )

    expect(error.code).toBe("input-error")
    expect(error.message).toMatch(/^--base-config names the config the base scan/)
  })
})
