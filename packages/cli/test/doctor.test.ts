import { join } from "node:path"
import {
  commitAll,
  FAKE_LANGUAGE_SERVER_SOURCE,
  type FakeLanguageServerBehaviour,
  fakeLanguageServer,
  git,
  initRepository,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { PluginManifest } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { type DoctorResult, EXIT, type ExitCode } from "../src"
import { EFFECTS_MANIFEST, pluginModuleSource } from "./plugin-fakes"
import { runCliIn } from "./run-cli"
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
          `^pass: git version .+; ${literal(workspace.root)} is a working tree with commits and its full history$`,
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

      expect(statuses(results)).toEqual(["fail config", ...SKIPPED_AFTER_SETUP, "warn git"])
      const expected = message(workspace.root)
      expect(results[0]?.message).toEqual(
        typeof expected === "string" ? expected : expect.stringMatching(expected),
      )
      expect(of(results, "git")).toEqual([`warn: ${NOT_A_REPOSITORY(workspace.root)}`])
      expect(code).toBe(EXIT.RUNTIME)
    },
  )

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
    await writeConfig(workspace.root, {
      ...TYPESCRIPT,
      frameworks: ["nestjs"],
      effects: ["effects-prsima", "./plugins/a.mjs", "./plugins/b.mjs", "./plugins/c.mjs"],
    })

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "plugin")).toEqual([
      expect.stringMatching(/^pass: languages "lang-typescript": lang-typescript /),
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
      await writeFileAt(workspace.root, `scripts/task${index}.py`, "print(1)\n")
    }

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "components")).toEqual(["pass: 1 component(s), detected: fixture"])
    expect(of(results, "languages")).toEqual([
      'warn: Component "fixture" holds enough py files for the language census to name the language, and no loaded language plugin reads it, so a scan reads none of those files. Aburi ships no plugin for it: load one that reads it, or leave the files out with ignore.',
    ])
    expect(of(results, "frameworks")).toEqual([
      'warn: Component "fixture" records the framework "nestjs", which no loaded plugin provides, so a scan classifies none of its files by it. Add "framework-nestjs" to frameworks.',
      "warn: framework-next provides nextjs, which no component records and no workspace manifest depends on a package for, so it can classify only the files of a component or package that records no framework. Remove it if the workspace does not use nextjs.",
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
    }

    const { results } = await doctor(workspace.root)

    expect([
      ...of(results, "languages"),
      ...of(results, "frameworks"),
      ...of(results, "effects"),
    ]).toEqual([
      "pass: ts: each read by a loaded language plugin",
      "pass: nestjs: each provided by a loaded plugin; vue: recorded, with no plugin Aburi ships",
      "pass: effects-prisma: listed for the libraries the workspace depends on",
    ])
  })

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
      'warn: Component "api" declares the language "py", and no loaded language plugin reads it, so a scan reads none of those files. Aburi ships no plugin for it: load one that reads it, or leave the files out with ignore.',
    ])
    expect(of(results, "frameworks")).toEqual([
      'warn: Component "api" lists "framework-next" in frameworks, which names a plugin, not a framework; the IR carries it as written. Write "nextjs".',
    ])
  })

  it("fails components that do not resolve, and skips what needs them", async () => {
    await repositoryWith(TYPESCRIPT)
    await writeFileAt(workspace.root, "pnpm-workspace.yaml", "- packages/*\n")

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
  })
})

describe("aburi doctor on the language servers", () => {
  async function withServer(behaviour: FakeLanguageServerBehaviour): Promise<string> {
    await writeFileAt(workspace.root, "fake-language-server.mjs", FAKE_LANGUAGE_SERVER_SOURCE)
    const server = fakeLanguageServer(join(workspace.root, "fake-language-server.mjs"), behaviour)
    await repositoryWith({
      ...TYPESCRIPT,
      lsp: { enabled: true, servers: { ts: { ...server, initializeTimeoutMs: 300 } } },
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

  it.each<[string, FakeLanguageServerBehaviour, string]>([
    [
      "answers initialize with an error",
      "refuses",
      "initialize failed (server-error: no workspace)",
    ],
    ["never answers", "silent", "it did not answer initialize within 300ms"],
    [
      "exits before it answers",
      "exits",
      "it exited with code 3 before it answered initialize; its stderr began: fake-language-server: cannot start",
    ],
  ])("fails a server that %s, and exits 1", async (_, behaviour, reason) => {
    const subject = await withServer(behaviour)

    const { code, results } = await doctor(workspace.root)

    expect(of(results, "lsp")).toEqual([
      `fail: ${subject}: ${reason}. A scan reads the language's calls without it.`,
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

function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
