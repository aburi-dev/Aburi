import { rename, symlink } from "node:fs/promises"
import { join } from "node:path"
import { makeLanguageId } from "@aburi/core"
import {
  commitAll,
  escapedForPattern,
  type FakeLanguageServerBehaviour,
  fakeLanguageServer,
  git,
  initRepository,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { PluginManifest } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { type DoctorResult, EXIT, type ExitCode, runDoctor } from "../src"
import { GIT_NOT_FOUND } from "../src/git/preflight"
import { fakeGit, gitOutput, refusedBy } from "./git"
import {
  EFFECTS_MANIFEST,
  FRAMEWORK_MANIFEST,
  LANG_MANIFEST,
  pluginModuleSource,
} from "./plugin-fakes"
import { runCliIn } from "./run-cli"
import { stubPluginRunning, stubPluginSource } from "./stub-language"
import { TYPESCRIPT, writeConfig, writeFileAt, writePackageJson } from "./workspace"

const workspace = useScratchWorkspace("doctor")

interface DoctorRun {
  code: ExitCode
  results: DoctorResult[]
}

async function doctor(cwd: string, args: readonly string[] = []): Promise<DoctorRun> {
  const { code, stdout, stderr } = await runCliIn(cwd, ["doctor", "--json", ...args])
  expect(stderr).toBe("")
  const { results } = JSON.parse(stdout) as { results: DoctorResult[] }
  return { code, results }
}

function statuses(results: readonly DoctorResult[]): string[] {
  return results.map(({ status, check }) => `${status} ${check}`)
}

function of(results: readonly DoctorResult[], check: DoctorResult["check"]): string[] {
  return results
    .filter((result) => result.check === check)
    .map(({ status, message }) => `${status}: ${message}`)
}

async function repositoryWith(config: Record<string, unknown>): Promise<void> {
  await initRepository(workspace.root)
  await writePackageJson(workspace.root)
  await writeConfig(workspace.root, config)
  await writeFileAt(workspace.root, "src/main.ts", "export const main = 1\n")
  await commitAll(workspace.root)
}

function effectsPlugin(
  name: string,
  fields: Partial<PluginManifest>,
  members = "  classify: () => null,",
): string {
  return pluginModuleSource(
    {
      ...EFFECTS_MANIFEST,
      name,
      provides: { ...EFFECTS_MANIFEST.provides, derivedByPrefixes: [`effects-plugin:${name}`] },
      ...fields,
    },
    members,
  )
}

const SKIPPED_AFTER_SETUP = [
  "skip components",
  "skip languages",
  "skip frameworks",
  "skip effects",
  "skip lsp",
]

const NOT_A_REPOSITORY = (root: string) =>
  `${root} is not inside a git repository, so aburi diff <base>..<head> would stop; a diff of IR files with --base and --head needs no git.`

describe("aburi doctor on a setup with nothing to fix", () => {
  it("passes every check it can make, skips the language servers the config leaves off, and exits 0", async () => {
    await repositoryWith(TYPESCRIPT)

    const { code, results } = await doctor(workspace.root)

    expect(statuses(results)).toEqual([
      "pass config",
      "pass plugin",
      "pass components",
      "pass languages",
      "pass frameworks",
      "pass effects",
      "skip lsp",
      "pass git",
    ])
    expect(of(results, "config")).toEqual([`pass: ${join(workspace.root, "aburi.json")}`])
    expect(of(results, "plugin")).toEqual([
      expect.stringMatching(/^pass: languages "lang-typescript": lang-typescript \S+, from .+$/),
    ])
    expect(of(results, "components")).toEqual(["pass: 1 component(s), detected: fixture"])
    expect(of(results, "lsp")).toEqual([
      "skip: lsp.enabled is not true, so a scan starts no language server",
    ])
    expect(of(results, "git")).toEqual([
      expect.stringMatching(
        new RegExp(
          `^pass: git version .+; ${escapedForPattern(workspace.root)} is a working tree with commits and its full history$`,
        ),
      ),
    ])
    expect(code).toBe(EXIT.SUCCESS)
  })

  it("writes one line per finding, its status and check padded, then the counts", async () => {
    await repositoryWith(TYPESCRIPT)

    const { code, stdout, stderr } = await runCliIn(workspace.root, ["doctor"])

    const lines = stdout.trimEnd().split("\n")
    expect(lines[0]).toBe(`pass  config      ${join(workspace.root, "aburi.json")}`)
    expect(lines[6]).toBe(
      "skip  lsp         lsp.enabled is not true, so a scan starts no language server",
    )
    expect(lines.at(-1)).toBe("7 passed, 0 warning(s), 0 failed, 1 skipped")
    expect(stderr).toBe("")
    expect(code).toBe(EXIT.SUCCESS)
  })

  it("writes the lines as results under --json, with the counts beside them", async () => {
    await repositoryWith(TYPESCRIPT)

    const { stdout } = await runCliIn(workspace.root, ["doctor", "--json"])

    const document = JSON.parse(stdout) as Record<string, unknown>
    expect(Object.keys(document)).toEqual(["results", "passed", "warnings", "failed", "skipped"])
    expect(document).toMatchObject({ passed: 7, warnings: 0, failed: 0, skipped: 1 })
    expect(stdout.endsWith("}\n")).toBe(true)
  })
})

describe("aburi doctor on the config", () => {
  it.each<[string, () => Promise<string[]>, (root: string) => string | RegExp]>([
    [
      "finds none",
      async () => [],
      (root) =>
        `No aburi.json or aburi.jsonc was found in ${root} or a directory above it, so a scan has no language plugin to load. Run aburi init.`,
    ],
    [
      "finds one that does not parse",
      async () => {
        await writeFileAt(workspace.root, "aburi.json", "{ nope")
        return []
      },
      () => /^Failed to load Aburi config: /,
    ],
    [
      "is pointed by --config at a file that is not there",
      async () => ["--config", "missing.json"],
      () => /^Failed to load Aburi config: .*missing\.json/,
    ],
  ])(
    "fails when it %s, skips the checks a scan would not reach, and exits 1",
    async (_, arrange, message) => {
      const args = await arrange()

      const { code, results } = await doctor(workspace.root, args)

      expect(statuses(results)).toEqual([
        "fail config",
        "skip plugin",
        ...SKIPPED_AFTER_SETUP,
        "warn git",
      ])
      const expected = message(workspace.root)
      expect(results[0]?.message).toEqual(
        typeof expected === "string" ? expected : expect.stringMatching(expected),
      )
      expect(of(results, "git")).toEqual([`warn: ${NOT_A_REPOSITORY(workspace.root)}`])
      expect(code).toBe(EXIT.RUNTIME)
    },
  )

  it("fails a gate a diff would refuse, and still checks the rest", async () => {
    await repositoryWith({ ...TYPESCRIPT, diff: { failOn: ["removed", "bogus"] } })

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "config")).toEqual([
      `fail: Failed to load Aburi config: Config at ${join(workspace.root, "aburi.json")}: /diff/failOn/1 "bogus" is invalid: unknown token "bogus"`,
    ])
    expect(statuses(results)).not.toContain("skip plugin")
    expect(code).toBe(EXIT.RUNTIME)
  })

  it("warns of a config below the workspace root, as a scan does", async () => {
    await repositoryWith({})
    await writeConfig(join(workspace.root, "tools"), TYPESCRIPT)

    const { results } = await doctor(join(workspace.root, "tools"))

    expect(of(results, "config")).toEqual([
      `pass: ${join(workspace.root, "tools", "aburi.json")}`,
      expect.stringMatching(/^warn: Config .* sits below the workspace root /),
    ])
  })
})

describe("aburi doctor on two configs in one directory", () => {
  it("warns of the one discovery never reads", async () => {
    await repositoryWith({})
    await writeConfig(workspace.root, TYPESCRIPT, "aburi.jsonc")

    const { results } = await doctor(workspace.root)

    expect(of(results, "config")).toEqual([
      `pass: ${join(workspace.root, "aburi.jsonc")}`,
      `warn: Discovery never reads ${join(workspace.root, "aburi.json")}, since it reads aburi.jsonc beside it first.`,
    ])
  })

  it.each([
    ["aburi.json", "the one discovery passes over"],
    ["alt.json", "one discovery never looks for"],
  ])("warns of none where --config names %s, %s", async (name) => {
    await repositoryWith(TYPESCRIPT)
    await writeConfig(workspace.root, TYPESCRIPT, "aburi.jsonc")
    await writeConfig(workspace.root, TYPESCRIPT, "alt.json")

    const { results } = await doctor(workspace.root, ["--config", name])

    expect(of(results, "config")).toEqual([`pass: ${join(workspace.root, name)}`])
  })

  it.skipIf(process.platform === "win32")(
    "warns, and runs the other checks, where it cannot tell whether there is a second",
    async () => {
      await repositoryWith(TYPESCRIPT)
      const second = join(workspace.root, "aburi.json")
      await rename(second, join(workspace.root, "aburi.jsonc"))
      await symlink("aburi.json", second)

      const { code, results } = await doctor(workspace.root)

      expect(of(results, "config")).toEqual([
        `pass: ${join(workspace.root, "aburi.jsonc")}`,
        expect.stringMatching(/^warn: Whether a config .* could not be told: .*ELOOP/),
      ])
      expect(statuses(results)).toContain("pass plugin")
      expect(code).toBe(EXIT.SUCCESS)
    },
  )
})

describe("aburi doctor on the plugins", () => {
  it("names every entry that does not load or initialize on its own line, and exits 1", async () => {
    await writeFileAt(workspace.root, "plugins/a.mjs", effectsPlugin("effects-a", {}))
    await writeFileAt(
      workspace.root,
      "plugins/b.mjs",
      effectsPlugin("effects-b", {
        provides: { ...EFFECTS_MANIFEST.provides, derivedByPrefixes: ["effects-plugin:effects-a"] },
      }),
    )
    await writeFileAt(
      workspace.root,
      "plugins/c.mjs",
      effectsPlugin(
        "effects-c",
        {},
        '  init: async () => { throw new Error("no database url") },\n  classify: () => null,',
      ),
    )
    await writeFileAt(
      workspace.root,
      "plugins/lang.mjs",
      stubPluginRunning({ init: '    throw new Error("no grammar")' }),
    )
    await writeConfig(workspace.root, {
      languages: [...TYPESCRIPT.languages, "./plugins/lang.mjs"],
      frameworks: ["nestjs"],
      effects: ["effects-prsima", "./plugins/a.mjs", "./plugins/b.mjs", "./plugins/c.mjs"],
    })

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "plugin")).toEqual([
      expect.stringMatching(/^pass: languages "lang-typescript": lang-typescript /),
      'fail: languages "./plugins/lang.mjs": Plugin "lang-stub" failed to initialize: no grammar',
      'fail: frameworks "nestjs": Plugin "nestjs" in "frameworks" is not a plugin name: a bare name resolves to "@aburi/nestjs", and the plugins there are named "framework-<name>". Write "framework-nestjs".',
      expect.stringMatching(
        /^fail: effects "effects-prsima": Failed to import plugin "effects-prsima" \(resolved to "@aburi\/effects-prsima"\): /,
      ),
      `pass: effects "./plugins/a.mjs": effects-a 0.0.0, from ${join(workspace.root, "plugins", "a.mjs")}`,
      expect.stringMatching(
        /^fail: effects "\.\/plugins\/b\.mjs": Plugin "\.\/plugins\/b\.mjs" cannot be registered: .*effects-plugin:effects-a/,
      ),
      'fail: effects "./plugins/c.mjs": Plugin "effects-c" failed to initialize: no database url',
    ])
    expect(statuses(results).slice(-6, -1)).toEqual(SKIPPED_AFTER_SETUP)
    expect(code).toBe(EXIT.RUNTIME)
  })

  it("fails the language plugins a scan refuses before it reads a file, each on its own line, and two that claim one extension on one more", async () => {
    await writeFileAt(
      workspace.root,
      "plugins/dated.mjs",
      stubPluginSource({
        ...LANG_MANIFEST,
        name: "lang-dated",
        version: "1.0.0-rc 1",
        languageId: makeLanguageId("dated"),
      }),
    )
    await writeFileAt(
      workspace.root,
      "plugins/bare.mjs",
      pluginModuleSource(
        { ...LANG_MANIFEST, name: "lang-bare", languageId: makeLanguageId("bare") },
        "  init: async () => {},",
      ),
    )
    await writeFileAt(
      workspace.root,
      "plugins/one.mjs",
      stubPluginSource({ ...LANG_MANIFEST, name: "lang-one", languageId: makeLanguageId("one") }),
    )
    await writeFileAt(
      workspace.root,
      "plugins/two.mjs",
      stubPluginSource({ ...LANG_MANIFEST, name: "lang-two", languageId: makeLanguageId("two") }),
    )
    await writeConfig(workspace.root, {
      languages: [
        "lang-typescript",
        "./plugins/dated.mjs",
        "./plugins/bare.mjs",
        "./plugins/one.mjs",
        "./plugins/two.mjs",
      ],
    })

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "plugin")).toEqual([
      expect.stringMatching(/^pass: languages "lang-typescript": /),
      'fail: languages "./plugins/dated.mjs": Language plugin "lang-dated" declares no grammarRevision, so its revision would be "lang-dated@1.0.0-rc 1", but a grammar revision is "<grammar-package>@<MAJOR.MINOR.PATCH>", e.g. "tree-sitter-typescript@0.23.2". Declare the plugin\'s grammarRevision in its manifest.',
      expect.stringMatching(/^fail: languages "\.\/plugins\/bare\.mjs": unexpected error: /),
      expect.stringMatching(/^pass: languages "\.\/plugins\/one\.mjs": lang-one /),
      expect.stringMatching(/^pass: languages "\.\/plugins\/two\.mjs": lang-two /),
      'fail: Two language plugins claim extension ".stub": "lang-one" and "lang-two"',
    ])
    expect(statuses(results).slice(-6, -1)).toEqual(SKIPPED_AFTER_SETUP)
    expect(code).toBe(EXIT.RUNTIME)
  })

  it("passes a frameworkHints entry as the framework plugin built from it, and judges no hint unused", async () => {
    await repositoryWith({
      ...TYPESCRIPT,
      frameworkHints: [
        {
          name: "express",
          classNamePatterns: { "*Handler": { extKind: "framework:express:handler" } },
        },
      ],
    })

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "plugin")).toEqual([
      expect.stringMatching(/^pass: languages "lang-typescript": /),
      'pass: frameworkHints "express": a framework plugin built from the entry',
    ])
    expect(of(results, "frameworks")).toEqual(["pass: no component records a framework"])
    expect(code).toBe(EXIT.SUCCESS)
  })

  it("fails a frameworkHints entry the registry refuses, and warns of pluginOptions given to a hint's plugin", async () => {
    await repositoryWith({
      ...TYPESCRIPT,
      frameworkHints: [
        { name: "acme", decorators: { A: { extKind: "framework:acme:a" } } },
        { name: "acme-two", decorators: { B: { extKind: "framework:acme:b" } } },
      ],
      pluginOptions: { "hint-acme": {} },
    })

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "plugin")).toEqual([
      expect.stringMatching(/^pass: languages "lang-typescript": /),
      'pass: frameworkHints "acme": a framework plugin built from the entry',
      expect.stringMatching(
        /^fail: frameworkHints "acme-two": frameworkHints entry "acme-two" cannot be registered: /,
      ),
      'warn: pluginOptions["hint-acme"] names the plugin built from the frameworkHints entry "acme", which takes no options; write its rules in that entry.',
    ])
    expect(code).toBe(EXIT.RUNTIME)
  })

  it("leaves nothing of an entry listed under the wrong type for a later entry to collide with", async () => {
    await repositoryWith({
      ...TYPESCRIPT,
      frameworks: ["./plugins/a.mjs"],
      effects: ["./plugins/b.mjs"],
    })
    await writeFileAt(workspace.root, "plugins/a.mjs", effectsPlugin("effects-a", {}))
    await writeFileAt(
      workspace.root,
      "plugins/b.mjs",
      effectsPlugin("effects-b", {
        provides: { ...EFFECTS_MANIFEST.provides, derivedByPrefixes: ["effects-plugin:effects-a"] },
      }),
    )

    const { results } = await doctor(workspace.root)

    expect(of(results, "plugin")).toEqual([
      expect.stringMatching(/^pass: languages "lang-typescript": /),
      'fail: frameworks "./plugins/a.mjs": Plugin "./plugins/a.mjs" is listed under frameworks but its manifest declares type "effects".',
      expect.stringMatching(/^pass: effects "\.\/plugins\/b\.mjs": effects-b 0\.0\.0, from /),
    ])
  })

  it("fails a config that lists no language plugin, with the message a scan stops with", async () => {
    await writeConfig(workspace.root, { effects: ["./plugins/a.mjs"] })
    await writeFileAt(workspace.root, "plugins/a.mjs", effectsPlugin("effects-a", {}))

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "plugin")).toEqual([
      expect.stringMatching(/^pass: effects "\.\/plugins\/a\.mjs": effects-a /),
      expect.stringMatching(/^fail: No language plugin is configured \(config: .*aburi\.json\)/),
    ])
    expect(code).toBe(EXIT.RUNTIME)
  })

  it("warns of an entry that adds nothing, an engines range the CLI is outside or that is no range, and a stray pluginOptions key, and exits 0", async () => {
    await repositoryWith({})
    await writeFileAt(
      workspace.root,
      "plugins/future.mjs",
      effectsPlugin("effects-future", { engines: { aburi: ">=99.0.0" } }),
    )
    await writeFileAt(
      workspace.root,
      "plugins/odd.mjs",
      effectsPlugin("effects-odd", { engines: { aburi: "the latest" } }),
    )
    await writeConfig(workspace.root, {
      languages: ["lang-typescript", "@aburi/lang-typescript"],
      effects: ["./plugins/future.mjs", "./plugins/odd.mjs"],
      pluginOptions: { "effects-nope": {} },
    })

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "plugin")).toEqual([
      expect.stringMatching(/^pass: languages "lang-typescript": /),
      'warn: languages "@aburi/lang-typescript" loads lang-typescript, which languages "lang-typescript" loaded already, so it adds nothing. Remove one of the two.',
      expect.stringMatching(
        /^pass: effects "\.\/plugins\/future\.mjs": effects-future 0\.0\.0, from /,
      ),
      expect.stringMatching(
        /^warn: effects "\.\/plugins\/future\.mjs": effects-future 0\.0\.0 declares engines\.aburi ">=99\.0\.0", and this CLI is \S+: a scan loads it all the same, but it was not written for this version\.$/,
      ),
      expect.stringMatching(/^pass: effects "\.\/plugins\/odd\.mjs": effects-odd 0\.0\.0, from /),
      'warn: effects "./plugins/odd.mjs": effects-odd declares engines.aburi "the latest", which is not a semver range, so it names no version of Aburi the plugin was written for.',
      'warn: pluginOptions["effects-nope"] names no loaded plugin (loaded: lang-typescript, effects-future, effects-odd).',
    ])
    expect(results.filter((result) => result.status === "fail")).toEqual([])
    expect(code).toBe(EXIT.SUCCESS)
  })
})

describe("aburi doctor on how the plugins fit the workspace", () => {
  it("warns of a language, a framework and a library no plugin reads, and of a framework plugin nothing in the workspace uses", async () => {
    await repositoryWith({ ...TYPESCRIPT, frameworks: ["framework-next"] })
    await writePackageJson(workspace.root, {
      name: "fixture",
      dependencies: { "@prisma/client": "^5.0.0", "@nestjs/core": "^10.0.0" },
    })
    for (let index = 0; index < 12; index += 1) {
      await writeFileAt(workspace.root, `scripts/task${index}.rb`, "puts 1\n")
    }

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "components")).toEqual(["pass: 1 component(s), detected: fixture"])
    expect(of(results, "languages")).toEqual([
      'warn: Component "fixture" holds enough rb files for the language census to name the language, and no loaded language plugin reads it, so a scan reads none of those files. Aburi ships no plugin for it: load one that reads it, or leave the files out with ignore.',
    ])
    expect(of(results, "frameworks")).toEqual([
      'warn: Component "fixture" records the framework "nestjs", which no loaded plugin provides, so a scan classifies none of its files by it. Add "framework-nestjs" to frameworks.',
      'warn: framework-next provides nextjs, which no component records and no workspace manifest depends on a package for (detection reads "next"), so it can classify only the files of a component or package that records no framework. Remove it if the workspace does not use nextjs.',
    ])
    expect(of(results, "effects")).toEqual([
      'warn: The workspace depends on @prisma/client, which "effects-prisma" reads, and the config does not list it, so a scan attributes no effect to that library. Add "effects-prisma" to effects.',
    ])
    expect(code).toBe(EXIT.SUCCESS)
  })

  it("passes what the plugins it loads cover, and says what it read", async () => {
    await repositoryWith({
      ...TYPESCRIPT,
      frameworks: ["framework-nestjs"],
      effects: ["effects-prisma"],
    })
    await writePackageJson(workspace.root, {
      name: "fixture",
      dependencies: { "@prisma/client": "^5.0.0", "@nestjs/core": "^10.0.0", vue: "^3.0.0" },
    })
    for (let index = 0; index < 12; index += 1) {
      await writeFileAt(workspace.root, `src/module${index}.ts`, "export const value = 1\n")
      await writeFileAt(workspace.root, `src/View${index}.vue`, "<script setup></script>\n")
    }

    const { results } = await doctor(workspace.root)

    expect([
      ...of(results, "languages"),
      ...of(results, "frameworks"),
      ...of(results, "effects"),
    ]).toEqual([
      "pass: ts, vue: each read by a loaded language plugin",
      "pass: nestjs: each provided by a loaded plugin; vue: recorded, with no plugin Aburi ships",
      "pass: effects-prisma: listed for the libraries the workspace depends on",
    ])
  })

  it("warns of a pyproject.toml the search for Python projects passes over", async () => {
    await repositoryWith({ languages: ["lang-python"] })
    await writeFileAt(workspace.root, "pyproject.toml", '[tool.poetry]\nname = "root"\n')
    await writeFileAt(workspace.root, "poetry.lock", "")
    await writeFileAt(workspace.root, "billing/pyproject.toml", '[tool.poetry]\nname = "billing"\n')
    await writeFileAt(workspace.root, "fixtures/pyproject.toml", "[tool.poetry\n")

    const { results } = await doctor(workspace.root)

    expect(of(results, "components")).toContainEqual(
      expect.stringMatching(
        /^warn: fixtures\/pyproject\.toml is not TOML that parses, at line 1, column \d+: .+, so the search for Python projects passes over it\.$/,
      ),
    )
  })

  it("warns of a language no plugin reads whose files are in no component", async () => {
    await repositoryWith({ ...TYPESCRIPT, components: [{ id: "web", roots: ["web"] }] })
    await writeFileAt(workspace.root, "web/index.ts", "export const value = 1\n")
    for (let index = 0; index < 10; index += 1) {
      await writeFileAt(workspace.root, `services/api/f${index}.go`, "package api\n")
      await writeFileAt(workspace.root, `scripts/f${index}.ts`, "export const value = 1\n")
    }

    const { results } = await doctor(workspace.root)

    expect(of(results, "languages")).toEqual([
      'warn: 10 go files are in no component, and no loaded language plugin reads go, so a scan reads none of them. Add "lang-go" to languages.',
    ])
  })

  it("says nothing of a language a component too small for the census holds", async () => {
    await repositoryWith(TYPESCRIPT)
    await writePackageJson(workspace.root, { name: "fixture" })
    for (let index = 0; index < 2; index += 1) {
      await writeFileAt(workspace.root, `src/module${index}.ts`, "export const value = 1\n")
      await writeFileAt(workspace.root, `scripts/task${index}.py`, "x = 1\n")
    }

    const { results } = await doctor(workspace.root)

    expect(of(results, "languages")).toEqual([
      "pass: the language census named no language in any component",
    ])
  })

  const elysiaPlugin = (provides: Record<string, unknown>): string =>
    pluginModuleSource(
      {
        ...FRAMEWORK_MANIFEST,
        name: "framework-elysia",
        provides: { ...FRAMEWORK_MANIFEST.provides, ...provides },
      },
      "  init: async () => {},\n  classifySymbol: () => null,",
    )
  const ELYSIA = {
    frameworks: ["elysia"],
    frameworkDetection: [{ dependency: "elysia", framework: "elysia" }],
  }

  it.each<
    [string, Record<string, unknown>, Record<string, string>, Record<string, unknown>, string[]]
  >([
    [
      "passes the framework it records for a package depending on it",
      ELYSIA,
      { elysia: "^1.0.0" },
      {},
      ["pass: elysia: each provided by a loaded plugin"],
    ],
    [
      "passes it when a manifest depends on it and the declared component records no framework",
      ELYSIA,
      { elysia: "^1.0.0" },
      { components: [{ id: "app", roots: ["."] }] },
      ["pass: no component records a framework"],
    ],
    [
      "warns of the plugin when no package depends on it, naming the package detection reads",
      {
        frameworks: ["elysia"],
        frameworkDetection: [
          { dependency: "elysia", framework: "elysia" },
          { dependency: "@elysiajs/eden", framework: "elysia" },
        ],
      },
      {},
      {},
      [
        'warn: framework-elysia provides elysia, which no component records and no workspace manifest depends on a package for (detection reads "elysia" or "@elysiajs/eden"), so it can classify only the files of a component or package that records no framework. Remove it if the workspace does not use elysia.',
      ],
    ],
    [
      "passes a plugin whose frameworks are not all ones detection records, though no package depends on it",
      {
        frameworks: ["elysia", "eden"],
        frameworkDetection: [{ dependency: "elysia", framework: "elysia" }],
      },
      {},
      {},
      ["pass: no component records a framework"],
    ],
    [
      "passes a plugin that declares no detection, though no package depends on it",
      { frameworks: ["elysia"] },
      {},
      {},
      ["pass: no component records a framework"],
    ],
    [
      "warns of a declared component whose package.json records a framework its list leaves out",
      ELYSIA,
      { elysia: "^1.0.0", react: "^19.0.0" },
      { components: [{ id: "app", roots: ["."], frameworks: ["react"] }] },
      [
        'warn: Component "app" records the framework "react", which no loaded plugin provides, so a scan classifies none of its files by it. Add "framework-react" to frameworks.',
        'warn: Component "app" lists the frameworks react, and its package.json records "elysia" too, so framework-elysia classifies none of its files. Add "elysia" to its frameworks.',
      ],
    ],
  ])(
    "judges a framework plugin that declares its dependency by that dependency: %s",
    async (_case, provides, dependencies, components, lines) => {
      await repositoryWith({ ...TYPESCRIPT, ...components, frameworks: ["./plugins/elysia.mjs"] })
      await writePackageJson(workspace.root, { name: "fixture", dependencies })
      await writeFileAt(workspace.root, "plugins/elysia.mjs", elysiaPlugin(provides))

      const { results } = await doctor(workspace.root)

      expect(of(results, "frameworks")).toEqual(lines)
    },
  )

  it("warns of a declared component's language no plugin reads, and of a plugin named where a framework belongs", async () => {
    await repositoryWith({
      ...TYPESCRIPT,
      frameworks: ["framework-next"],
      components: [
        { id: "api", roots: ["."], languages: ["ts", "py"], frameworks: ["framework-next"] },
      ],
    })

    const { results } = await doctor(workspace.root)

    expect(of(results, "components")).toEqual([
      "pass: 1 component(s), as the config declares them: api",
    ])
    expect(of(results, "languages")).toEqual([
      'warn: Component "api" declares the language "py", and no loaded language plugin reads it, so a scan reads none of those files. Add "lang-python" to languages.',
    ])
    expect(of(results, "frameworks")).toEqual([
      'warn: Component "api" lists "framework-next" in frameworks, which names a plugin, not a framework; the IR carries it as written. Write "nextjs".',
    ])
  })

  it("passes a declared language a third-party plugin reads, and the ts a component that declares none is given", async () => {
    await repositoryWith({
      languages: ["./plugins/ruby.mjs"],
      components: [
        { id: "app", roots: ["app"], languages: ["rb"] },
        { id: "lib", roots: ["lib"] },
      ],
    })
    await writeFileAt(
      workspace.root,
      "plugins/ruby.mjs",
      stubPluginSource({
        ...LANG_MANIFEST,
        name: "lang-ruby",
        languageId: makeLanguageId("rb"),
      }),
    )

    const { results } = await doctor(workspace.root)

    expect(of(results, "languages")).toEqual(["pass: rb: each read by a loaded language plugin"])
  })

  it("warns of a workspace package no component holds whose package.json does not parse, as a scan does", async () => {
    await repositoryWith({ ...TYPESCRIPT, components: [{ id: "api", roots: ["packages/api"] }] })
    await writeFileAt(workspace.root, "pnpm-workspace.yaml", "packages:\n  - packages/*\n")
    await writePackageJson(join(workspace.root, "packages", "api"), { name: "api" })
    await writeFileAt(workspace.root, "packages/web/package.json", "{ nope")

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "components")).toEqual([
      "pass: 1 component(s), as the config declares them: api",
      expect.stringMatching(
        /^warn: packages\/web\/package\.json could not be read \(.+\), so the package it declares is not known as the workspace's, and an import of its name reads as one from outside the workspace\.$/,
      ),
    ])
    expect(code).toBe(EXIT.SUCCESS)
  })

  it.each<[string, () => Promise<void>]>([
    [
      "a pnpm-workspace.yaml that does not parse",
      async () => {
        await repositoryWith(TYPESCRIPT)
        await writeFileAt(workspace.root, "pnpm-workspace.yaml", "- packages/*\n")
      },
    ],
    [
      "a declared component's package.json that does not parse",
      async () => {
        await repositoryWith({
          ...TYPESCRIPT,
          components: [{ id: "api", roots: ["packages/api"] }],
        })
        await writeFileAt(workspace.root, "packages/api/package.json", "{ nope")
      },
    ],
  ])(
    "fails components a scan cannot resolve for %s, and skips what needs them",
    async (_, arrange) => {
      await arrange()

      const { code, results } = await doctor(workspace.root)

      expect(statuses(results)).toEqual([
        "pass config",
        "pass plugin",
        "fail components",
        "skip languages",
        "skip frameworks",
        "skip effects",
        "skip lsp",
        "pass git",
      ])
      expect(of(results, "components")).toEqual([
        expect.stringMatching(/^fail: Failed to resolve components: /),
      ])
      expect(code).toBe(EXIT.RUNTIME)
    },
  )
})

describe("aburi doctor on the language servers", () => {
  async function withServer(behaviour: FakeLanguageServerBehaviour): Promise<string> {
    const server = fakeLanguageServer(behaviour)
    // Generous, since starting Node on a loaded machine can take seconds.
    await repositoryWith({
      ...TYPESCRIPT,
      lsp: { enabled: true, servers: { ts: { ...server, initializeTimeoutMs: 10_000 } } },
    })
    return `ts (${server.command})`
  }

  it("passes a server that answers initialize, naming the server it says it is", async () => {
    const subject = await withServer("answers")

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "lsp")).toEqual([
      `pass: ${subject}: answered initialize as fake-language-server 1.0.0`,
    ])
    expect(code).toBe(EXIT.SUCCESS)
  })

  it("fails a server that does not answer initialize, with the probe's reason, and exits 1", async () => {
    const subject = await withServer("refuses")

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "lsp")).toEqual([
      `fail: ${subject}: initialize failed (server-error: no workspace). A scan reads the language's calls without it.`,
    ])
    expect(code).toBe(EXIT.RUNTIME)
  })

  it("fails a server found nowhere, and warns of a key no language plugin answers to", async () => {
    await repositoryWith({
      ...TYPESCRIPT,
      lsp: {
        enabled: true,
        servers: { py: { command: "pylsp" }, ts: { command: "aburi-no-such-lsp-server" } },
      },
    })

    const { results } = await doctor(workspace.root)

    expect(of(results, "lsp")).toEqual([
      "warn: lsp.servers.py names no loaded language plugin (loaded: ts), so its server is never started.",
      "fail: ts (aburi-no-such-lsp-server): it is neither among the workspace root's installed commands (node_modules/.bin) nor on PATH. A scan reads the language's calls without it.",
    ])
  })

  it("warns of LSP turned on with no server to start", async () => {
    await repositoryWith({ ...TYPESCRIPT, lsp: { enabled: true } })

    const { results } = await doctor(workspace.root)

    expect(of(results, "lsp")).toEqual([
      "warn: lsp.enabled is true, and lsp.servers names no server, so a scan starts none.",
    ])
  })
})

describe("aburi doctor on git", () => {
  it.each<[string, () => Promise<string>, (root: string) => string]>([
    [
      "a directory in no repository",
      async () => {
        await writePackageJson(workspace.root)
        await writeConfig(workspace.root, TYPESCRIPT)
        return workspace.root
      },
      NOT_A_REPOSITORY,
    ],
    [
      "a repository with no commits",
      async () => {
        await initRepository(workspace.root)
        await writeConfig(workspace.root, TYPESCRIPT)
        return workspace.root
      },
      (root) =>
        `The repository at ${root} has no commits yet, so aburi diff <base>..<head> would stop; a diff of IR files with --base and --head needs no git.`,
    ],
    [
      "a sparse checkout",
      async () => {
        await repositoryWith(TYPESCRIPT)
        await git(["config", "core.sparseCheckout", "true"], workspace.root)
        return workspace.root
      },
      () =>
        "Sparse-checkout detected. aburi diff requires full file tree. Disable with: git sparse-checkout disable",
    ],
    [
      "a shallow clone",
      async () => {
        const origin = join(workspace.root, "origin")
        await initRepository(origin)
        await writeConfig(origin, TYPESCRIPT)
        await commitAll(origin, "c1")
        await writeFileAt(origin, "src/main.ts", "export const main = 2\n")
        await commitAll(origin, "c2")
        const clone = join(workspace.root, "clone")
        await git(["clone", "-q", "--depth", "1", `file://${origin}`, clone], workspace.root)
        return clone
      },
      () =>
        "Repository is shallow. aburi diff requires base ref history. Run: git fetch --unshallow",
    ],
  ])(
    "warns of %s with what aburi diff <base>..<head> would stop on, and exits 0",
    async (_, arrange, message) => {
      const cwd = await arrange()

      const { code, results } = await doctor(cwd)

      expect(of(results, "git")).toEqual([`warn: ${message(cwd)}`])
      expect(code).toBe(EXIT.SUCCESS)
    },
  )
})

describe("aburi doctor on what git answers", () => {
  const STOPS =
    "so aburi diff <base>..<head> would stop; a diff of IR files with --base and --head needs no git"

  it.each<[string, Parameters<typeof fakeGit>[0], (root: string) => string]>([
    [
      "a git that cannot be started",
      {
        handlers: {
          "--version": () => {
            throw Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" })
          },
        },
      },
      () => GIT_NOT_FOUND,
    ],
    [
      "a git that will not say whether a repository it is in is a working tree",
      {
        handlers: {
          "rev-parse --is-inside-work-tree": refusedBy("fatal: detected dubious ownership"),
        },
      },
      (root) =>
        `git would not say whether ${root} is in a working tree, ${STOPS}. What it reported: fatal: detected dubious ownership`,
    ],
    [
      "a directory inside a git directory",
      { handlers: { "rev-parse --is-inside-work-tree": () => gitOutput("false\n") } },
      (root) => `${root} is inside a git directory, not a working tree, ${STOPS}.`,
    ],
    [
      "a git that will not list the commits",
      { handlers: { "rev-list --all": refusedBy("fatal: bad object refs/heads/x") } },
      (root) =>
        `git would not list the commits of the repository at ${root}, ${STOPS}. What it reported: fatal: bad object refs/heads/x`,
    ],
  ])("warns of %s, with what git reported", async (_, options, message) => {
    await repositoryWith(TYPESCRIPT)
    const { runner } = fakeGit({
      ...options,
      handlers: {
        "--version": () => gitOutput("git version 2.99.0\n"),
        "rev-parse --show-toplevel": () => gitOutput(`${workspace.root}\n`),
        ...options?.handlers,
      },
    })

    const { results, exitCode } = await runDoctor({ cwd: workspace.root, git: runner })

    expect(of(results, "git")).toEqual([`warn: ${message(workspace.root)}`])
    expect(exitCode).toBe(EXIT.SUCCESS)
  })
})
