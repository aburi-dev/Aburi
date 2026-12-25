import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { frameworkHintPlugins } from "@aburi/config"
import { makeLanguageId } from "@aburi/core"
import { prismaEffectsPlugin } from "@aburi/effects-prisma"
import { RegistryError } from "@aburi/plugin-registry"
import { errorFrom, useScratchWorkspace } from "@aburi/test-support"
import type { Config, FrameworkPlugin, Provides } from "@aburi/types"
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import {
  CliError,
  DEFAULT_OUTPUT_DIRNAME,
  EXIT,
  type LoadPluginsOptions,
  loadPlugins,
} from "../src"
import { pathExists } from "../src/fs-probe"
import {
  EFFECTS_MANIFEST,
  FAKE_EFFECTS_PLUGIN,
  FAKE_LANGUAGE_PLUGIN,
  FRAMEWORK_MANIFEST,
  LANG_MANIFEST,
  pluginModuleSource,
} from "./plugin-fakes"
import { runCliIn } from "./run-cli"
import { stubPluginSource, writeStubWorkspace } from "./stub-language"
import { writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("plugin-loading")

const { languageId: _languageId, ...MANIFEST_WITHOUT_LANGUAGE_ID } = LANG_MANIFEST

const FRAMEWORK_CORE: FrameworkPlugin = {
  manifest: {
    ...FRAMEWORK_MANIFEST,
    name: "framework-core",
    provides: { ...FRAMEWORK_MANIFEST.provides, frameworks: ["core"] },
  },
  init: async () => {},
  classifySymbol: () => null,
}

const withManifest = (fields: Record<string, unknown>) => ({
  ...FAKE_EFFECTS_PLUGIN,
  manifest: { ...EFFECTS_MANIFEST, ...fields },
})

function load(config: Config, module: unknown, extra: Partial<LoadPluginsOptions> = {}) {
  return loadPlugins({
    config,
    workspaceRoot: "/tmp",
    importModule: async () => module,
    ...extra,
  })
}

/** `loadPlugins` with every specifier answered from `modules`, by name. */
function loadModules(config: Config, modules: Record<string, unknown>) {
  return loadPlugins({
    config,
    workspaceRoot: "/tmp",
    importModule: async (specifier) => {
      const module = modules[specifier]
      if (module === undefined)
        throw new Error(`test asked for an unstubbed specifier: ${specifier}`)
      return module
    },
  })
}

describe("loadPlugins — finding the plugin in a module", () => {
  it("takes a named export carrying a manifest, and files it under its field", async () => {
    const loaded = await load(
      { languages: ["lang-fake"] },
      { langFakePlugin: FAKE_LANGUAGE_PLUGIN },
    )

    expect(loaded.languages).toEqual([FAKE_LANGUAGE_PLUGIN])
    expect(loaded.frameworks).toEqual([])
    expect(loaded.effects).toEqual([])
    expect(loaded.registry.listPlugins().map((p) => p.name)).toEqual(["lang-fake"])
  })

  it("prefers the default export", async () => {
    const loaded = await load(
      { effects: ["effects-fake"] },
      {
        default: FAKE_EFFECTS_PLUGIN,
        somethingElse: { manifest: { name: "other", type: "effects" } },
      },
    )

    expect(loaded.effects).toEqual([FAKE_EFFECTS_PLUGIN])
  })

  it("refuses two entries that load different modules under one manifest, naming both", async () => {
    const patched = { ...FAKE_LANGUAGE_PLUGIN }
    const modules: Record<string, unknown> = {
      "@aburi/lang-fake": { plugin: FAKE_LANGUAGE_PLUGIN },
      "./patched/lang-fake.mjs": { plugin: patched },
    }

    const error = await errorFrom(CliError, () =>
      loadPlugins({
        config: { languages: ["lang-fake", "./patched/lang-fake.mjs"] },
        workspaceRoot: "/tmp",
        importModule: async (specifier) =>
          modules[specifier.startsWith("file:") ? "./patched/lang-fake.mjs" : specifier],
      }),
    )

    expect([error.code, error.message]).toEqual([
      "plugin-error",
      `Plugin "./patched/lang-fake.mjs" cannot be registered: it loads other code than "lang-fake" under the same manifest, "${LANG_MANIFEST.name}" ${LANG_MANIFEST.version}. List the one to run.`,
    ])
  })

  it("loads a plugin listed twice once, under the entry that loaded it first", async () => {
    const modules: Record<string, unknown> = {
      "@aburi/lang-fake": { plugin: FAKE_LANGUAGE_PLUGIN },
      "@aburi/effects-fake": { plugin: FAKE_EFFECTS_PLUGIN },
    }
    const loaded = await loadPlugins({
      config: {
        languages: ["lang-fake", "@aburi/lang-fake"],
        effects: ["@aburi/effects-fake", "effects-fake"],
      },
      workspaceRoot: "/tmp",
      importModule: async (specifier) => modules[specifier],
    })

    expect(loaded.languages).toEqual([FAKE_LANGUAGE_PLUGIN])
    expect(loaded.effects).toEqual([FAKE_EFFECTS_PLUGIN])
    expect([...loaded.listedIn]).toEqual([
      ["lang-fake", { field: "languages", ref: "lang-fake" }],
      ["effects-fake", { field: "effects", ref: "@aburi/effects-fake" }],
    ])
  })

  it("takes the export whose manifest declares a name and a type over a part of one sorted ahead", async () => {
    const loaded = await load(
      { effects: ["effects-fake"] },
      { base: { manifest: { version: "0.0.0" } }, myPlugin: FAKE_EFFECTS_PLUGIN },
    )

    expect(loaded.effects).toEqual([FAKE_EFFECTS_PLUGIN])
  })

  it.each<[string, Config, () => Promise<unknown>, string]>([
    [
      "a module that fails to import",
      { languages: ["lang-fake"] },
      async () => {
        throw new Error("Cannot find package '@aburi/lang-fake'")
      },
      'Failed to import plugin "lang-fake" (resolved to "@aburi/lang-fake"): Cannot find package',
    ],
    [
      "a specifier that resolves to no module",
      { languages: ["lang-fake"] },
      async () => 42,
      'Plugin "lang-fake" resolved to a number, not a module.',
    ],
    [
      "a module with no export carrying a manifest",
      { languages: ["lang-fake"] },
      async () => ({ hello: 1 }),
      "module has no export carrying a `manifest` field",
    ],
    [
      "a plugin whose manifest declares no type",
      { effects: ["effects-fake"] },
      async () => ({ plugin: withManifest({ type: undefined }) }),
      'Plugin "effects-fake" is listed under effects but its manifest declares no type. Declare "type": "effects".',
    ],
    [
      "a plugin whose manifest type is not a string",
      { effects: ["effects-fake"] },
      async () => ({ plugin: withManifest({ type: ["effects"] }) }),
      'Plugin "effects-fake" is listed under effects but its manifest declares type ["effects"].',
    ],
    [
      "a plugin whose manifest name is not a string",
      { effects: ["effects-fake"] },
      async () => ({ plugin: withManifest({ name: 5 }) }),
      'Plugin "effects-fake" cannot be registered: Plugin manifest name must be a string (got number)',
    ],
    [
      "a plugin whose manifest type disagrees with its field",
      { effects: ["lang-fake"] },
      async () => ({ plugin: FAKE_LANGUAGE_PLUGIN }),
      'Plugin "lang-fake" is listed under effects but its manifest declares type "lang".',
    ],
    [
      "a plugin listed again under a field its type disagrees with",
      { languages: ["lang-fake"], effects: ["@aburi/lang-fake"] },
      async () => ({ plugin: FAKE_LANGUAGE_PLUGIN }),
      'Plugin "@aburi/lang-fake" is listed under effects but its manifest declares type "lang".',
    ],
  ])("reports %s as the plugin's fault", async (_, config, importModule, says) => {
    const error = await errorFrom(CliError, () =>
      loadPlugins({ config, workspaceRoot: "/tmp", importModule }),
    )

    expect(error.code).toBe("plugin-error")
    expect(error.message).toContain(says)
  })
})

describe("loadPlugins — where a plugin named by package is imported from", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const entry = (plugin: Partial<typeof EFFECTS_MANIFEST> = {}) =>
    pluginModuleSource({ ...EFFECTS_MANIFEST, ...plugin }, "  classify: () => null,")

  /** A package in the scratch root's `node_modules`: `manifest` goes into its package.json. */
  async function installInWorkspace(
    name: string,
    manifest: Record<string, unknown>,
    files: Record<string, string> = { "index.js": entry() },
  ): Promise<string> {
    const directory = resolve(workspace.root, "node_modules", name)
    await writeFileAt(
      directory,
      "package.json",
      JSON.stringify({ name, type: "module", ...manifest }),
    )
    for (const [file, content] of Object.entries(files)) {
      await writeFileAt(directory, file, content)
    }
    return directory
  }

  const loadFromWorkspace = (effects: string[], root = ".") =>
    loadPlugins({ config: { effects }, workspaceRoot: resolve(workspace.root, root) })

  it.each([
    ["at the workspace root", "."],
    ["above the workspace root", "apps/web"],
  ])("imports a package the workspace installed %s and the CLI does not carry", async (_, root) => {
    await installInWorkspace(
      "@myorg/aburi-x",
      { exports: "./index.js" },
      { "index.js": entry({ name: "effects-x" }) },
    )

    const loaded = await loadFromWorkspace(["@myorg/aburi-x"], root)

    expect(loaded.effects.map((plugin) => plugin.manifest.name)).toEqual(["effects-x"])
  })

  it("imports a package the workspace installed, whatever the workspace's own package.json holds", async () => {
    await writeFileAt(workspace.root, "package.json", "{ not json")
    await installInWorkspace(
      "@myorg/aburi-x",
      { exports: "./index.js" },
      { "index.js": entry({ name: "effects-x" }) },
    )

    const loaded = await loadFromWorkspace(["@myorg/aburi-x"])

    expect(loaded.effects.map((plugin) => plugin.manifest.name)).toEqual(["effects-x"])
  })

  it("imports the workspace's copy of a package the CLI carries too", async () => {
    await installInWorkspace(
      "@aburi/effects-prisma",
      { main: "./index.js" },
      { "index.js": entry({ name: "effects-prisma", version: "9.9.9" }) },
    )

    const loaded = await loadFromWorkspace(["effects-prisma"])

    expect(loaded.effects.map((plugin) => plugin.manifest.version)).toEqual(["9.9.9"])
  })

  it.each([
    ["only a directory with no manifest", true],
    ["nothing", false],
  ])(
    "imports the CLI's own copy of a package where the workspace holds %s",
    async (_, leftover) => {
      if (leftover) {
        await mkdir(resolve(workspace.root, "node_modules/@aburi/effects-prisma/dist"), {
          recursive: true,
        })
      }

      const loaded = await loadFromWorkspace(["effects-prisma"])

      expect(loaded.effects).toHaveLength(1)
      expect(loaded.effects[0]).toBe(prismaEffectsPlugin)
    },
  )

  it.each<[string, Record<string, unknown>, Record<string, string>]>([
    [
      "an `exports` map with no entry for it",
      { exports: { "./other": "./index.js" } },
      { "index.js": entry() },
    ],
    [
      "an `exports` target that is not there",
      { exports: "./dist/index.js" },
      { "index.js": entry() },
    ],
    ["a `main` that is not there, nor an index", { main: "./dist/index.js" }, {}],
    [
      "a module it imports that is not installed",
      { exports: "./index.js" },
      { "index.js": `import "aburi-no-such-dependency"\n${entry()}` },
    ],
  ])(
    "fails on a workspace install with %s, rather than taking the CLI's copy",
    async (_, manifest, files) => {
      const directory = await installInWorkspace("@aburi/effects-prisma", manifest, files)

      const error = await errorFrom(CliError, () => loadFromWorkspace(["effects-prisma"]))

      expect(error.code).toBe("plugin-error")
      expect(error.message).toContain(directory)
    },
  )

  it.each<[string, string, string[], string]>([
    ["Node's own conditions", "", [], "effects-sync"],
    ["one Node's command line adds", "", ["--conditions", "development"], "effects-development"],
    ["one NODE_OPTIONS adds", "--conditions=development", [], "effects-development"],
    [
      "one NODE_OPTIONS adds by the short flag",
      "--no-warnings -C development",
      [],
      "effects-development",
    ],
    ["one NODE_OPTIONS quotes", '--conditions "development"', [], "effects-development"],
  ])(
    "picks the entry of a workspace package's exports by %s",
    async (_, nodeOptions, execArgv, name) => {
      vi.stubEnv("NODE_OPTIONS", nodeOptions)
      const nodeExecArgv = process.execArgv
      process.execArgv = execArgv
      onTestFinished(() => {
        process.execArgv = nodeExecArgv
      })
      await installInWorkspace(
        "@myorg/aburi-x",
        {
          exports: {
            development: "./development.js",
            "module-sync": "./sync.js",
            default: "./index.js",
          },
        },
        {
          "index.js": entry({ name: "effects-default" }),
          "development.js": entry({ name: "effects-development" }),
          "sync.js": entry({ name: "effects-sync" }),
        },
      )

      const loaded = await loadFromWorkspace(["@myorg/aburi-x"])

      expect(loaded.effects.map((plugin) => plugin.manifest.name)).toEqual([name])
    },
  )

  it("names the workspace and the CLI when neither has the package", async () => {
    const error = await errorFrom(CliError, () => loadFromWorkspace(["@myorg/aburi-missing"]))

    expect(error.code).toBe("plugin-error")
    expect(error.message).toContain("Cannot find package '@myorg/aburi-missing'")
    expect(error.message).toContain(workspace.root)
    expect(error.message).toContain(fileURLToPath(new URL("../src", import.meta.url)))
  })

  it("reports the import's own failure when the CLI holds the package but not the module named", async () => {
    const error = await errorFrom(CliError, () =>
      loadFromWorkspace(["@aburi/schema/aburi.no-such-plugin.json"]),
    )

    expect(error.code).toBe("plugin-error")
    expect(error.message).toContain("aburi.no-such-plugin.json")
    expect(error.message).not.toContain(workspace.root)
  })
})

describe("loadPlugins — frameworkHints", () => {
  it("registers each entry under framework:hint and runs it after the configured frameworks", async () => {
    const fakeFramework: FrameworkPlugin = { ...FRAMEWORK_CORE, manifest: FRAMEWORK_MANIFEST }

    const loaded = await load(
      { frameworks: ["framework-fake"] },
      { plugin: fakeFramework },
      {
        syntheticPlugins: frameworkHintPlugins({
          frameworkHints: [
            {
              name: "acme",
              decorators: { AcmeController: { extKind: "framework:acme:controller" } },
            },
          ],
        }),
      },
    )

    expect(loaded.frameworks.map((p) => p.manifest.name)).toEqual(["framework-fake", "hint-acme"])
    expect(loaded.registry.findExtKind("framework:hint:acme:controller")?.owner.name).toBe(
      "hint-acme",
    )
  })

  it("reports an entry the registry refuses as a config error naming the entry", async () => {
    const error = await errorFrom(CliError, () =>
      load(
        {},
        {},
        {
          syntheticPlugins: frameworkHintPlugins({
            frameworkHints: [
              { name: "acme", decorators: { A: { extKind: "framework:acme:a" } } },
              { name: "acme-two", decorators: { B: { extKind: "framework:acme:b" } } },
            ],
          }),
        },
      ),
    )

    expect(error.code).toBe("config-error")
    expect(error.message).toContain(`frameworkHints entry "acme-two"`)
    expect(error.cause).toBeInstanceOf(RegistryError)
  })
})

describe("loadPlugins — a manifest the registry refuses", () => {
  it.each<[string, Config, Record<string, unknown>, string, string]>([
    [
      "a reserved namespace",
      { frameworks: ["framework-core"] },
      { "@aburi/framework-core": { plugin: FRAMEWORK_CORE } },
      "framework-core",
      "reserved-namespace",
    ],
    [
      "a prefix two plugins claim",
      { effects: ["effects-a", "effects-b"] },
      {
        "@aburi/effects-a": { plugin: FAKE_EFFECTS_PLUGIN },
        "@aburi/effects-b": {
          plugin: {
            ...FAKE_EFFECTS_PLUGIN,
            manifest: { ...EFFECTS_MANIFEST, name: "effects-other" },
          },
        },
      },
      "effects-b",
      "duplicate-prefix",
    ],
    [
      "a language token two plugins claim",
      { languages: ["lang-fake", "lang-other"] },
      {
        "@aburi/lang-fake": { plugin: FAKE_LANGUAGE_PLUGIN },
        "@aburi/lang-other": {
          plugin: {
            ...FAKE_LANGUAGE_PLUGIN,
            manifest: { ...FAKE_LANGUAGE_PLUGIN.manifest, name: "lang-other" },
          },
        },
      },
      "lang-other",
      "duplicate-id",
    ],
    [
      "a language plugin whose manifest names no language token",
      { languages: ["lang-fake"] },
      {
        "@aburi/lang-fake": {
          plugin: { ...FAKE_LANGUAGE_PLUGIN, manifest: MANIFEST_WITHOUT_LANGUAGE_ID },
        },
      },
      "lang-fake",
      "manifest-invalid",
    ],
    [
      "a worker heap that is not a number",
      { languages: ["lang-fake"] },
      {
        "@aburi/lang-fake": {
          plugin: {
            ...FAKE_LANGUAGE_PLUGIN,
            manifest: {
              ...FAKE_LANGUAGE_PLUGIN.manifest,
              capabilities: { wasmHeapPerWorkerMB: "big" },
            },
          },
        },
      },
      "lang-fake",
      "manifest-invalid",
    ],
  ])(
    "reports %s as a fault of the plugin's config entry, keeping the registry's error as the cause",
    async (_, config, modules, ref, code) => {
      const error = await errorFrom(CliError, () => loadModules(config, modules))

      expect(error.code).toBe("plugin-error")
      expect(error.cause).toBeInstanceOf(RegistryError)
      const cause = error.cause as RegistryError
      expect(cause.code).toBe(code)
      expect(error.message).toBe(`Plugin "${ref}" cannot be registered: ${cause.message}`)
    },
  )

  it("lets a failure the registry did not code through unchanged", async () => {
    const boom = new TypeError("serialization exploded")
    const manifest = {
      ...EFFECTS_MANIFEST,
      get version(): string {
        throw boom
      },
    }

    const error = await errorFrom(TypeError, () =>
      loadModules(
        { effects: ["effects-fake"] },
        { "@aburi/effects-fake": { plugin: { ...FAKE_EFFECTS_PLUGIN, manifest } } },
      ),
    )

    expect(error).toBe(boom)
  })
})

function frameworkModule(name: string, provides: Partial<Provides>): string {
  return pluginModuleSource(
    { ...FRAMEWORK_MANIFEST, name, provides: { ...FRAMEWORK_MANIFEST.provides, ...provides } },
    `  init: async () => {},
  classifySymbol: () => null,`,
  )
}

describe("aburi scan — a configured plugin that cannot be loaded", () => {
  it.each<[string, Record<string, unknown>, Record<string, string>, string]>([
    [
      "fails to import",
      { frameworks: ["./framework-missing.mjs"] },
      {},
      'Failed to import plugin "./framework-missing.mjs"',
    ],
    [
      "declares a prefix another configured plugin declared",
      { frameworks: ["./framework-one.mjs", "./framework-two.mjs"] },
      {
        "framework-one.mjs": frameworkModule("framework-one", {
          extKindPrefixes: ["framework:acme"],
        }),
        "framework-two.mjs": frameworkModule("framework-two", {
          extKindPrefixes: ["framework:acme"],
        }),
      },
      'Plugin "./framework-two.mjs" cannot be registered: extKind prefix "framework:acme" is already declared by plugin "framework-one".',
    ],
    [
      "has the name of another configured plugin and a different manifest",
      { frameworks: ["./framework-one.mjs", "./framework-copy.mjs"] },
      {
        "framework-one.mjs": frameworkModule("framework-one", {
          extKindPrefixes: ["framework:acme"],
        }),
        "framework-copy.mjs": frameworkModule("framework-one", {
          extKindPrefixes: ["framework:copy"],
        }),
      },
      'Plugin "./framework-copy.mjs" cannot be registered: Plugin "framework-one" is already registered with a different manifest.',
    ],
    [
      "declares a name in a reserved namespace",
      { frameworks: ["./framework-core.mjs"] },
      { "framework-core.mjs": frameworkModule("framework-core", { frameworks: ["core"] }) },
      'Plugin "./framework-core.mjs" cannot be registered: Plugin "framework-core" declares framework name "core" inside a reserved namespace',
    ],
    [
      "detects a dependency as its framework that Aburi's own table detects as another",
      { frameworks: ["./framework-elysia.mjs"] },
      {
        "framework-elysia.mjs": frameworkModule("framework-elysia", {
          frameworks: ["elysia"],
          frameworkDetection: [{ dependency: "express", framework: "elysia" }],
        }),
      },
      'Plugin "./framework-elysia.mjs" cannot be registered: Dependency "express" is detected as framework "express" by Aburi\'s own table, so plugin "framework-elysia" cannot detect it as "elysia".',
    ],
    [
      "declares a prefix outside the namespaces its type may own",
      { frameworks: ["./framework-shape.mjs"] },
      {
        "framework-shape.mjs": frameworkModule("framework-shape", {
          extKindPrefixes: ["effects:acme"],
        }),
      },
      'Plugin "./framework-shape.mjs" cannot be registered: Plugin "framework-shape" (type framework) declares extKind prefix "effects:acme" outside its allowed roots',
    ],
    [
      "declares a prefix off the schema's pattern",
      { frameworks: ["./framework-capital.mjs"] },
      {
        "framework-capital.mjs": frameworkModule("framework-capital", {
          extKindPrefixes: ["framework:Acme"],
        }),
      },
      'Plugin "./framework-capital.mjs" cannot be registered: Plugin "framework-capital" manifest does not conform to aburi.plugin.v1.json: /provides/extKindPrefixes/0 must match pattern',
    ],
    [
      "holds a manifest value JSON cannot carry",
      { frameworks: ["./framework-odd.mjs"] },
      {
        "framework-odd.mjs": `${frameworkModule("framework-odd", {})}plugin.manifest.homepage = undefined\n`,
      },
      'Plugin "./framework-odd.mjs" cannot be registered: Plugin manifest contains a non-JSON value (undefined) at $.homepage',
    ],
    [
      "has a manifest without a version",
      { frameworks: ["./framework-nov.mjs"] },
      {
        "framework-nov.mjs": `${frameworkModule("framework-nov", {})}delete plugin.manifest.version\n`,
      },
      'Plugin "./framework-nov.mjs" cannot be registered: Plugin "framework-nov" manifest version must be a string (got undefined).',
    ],
    [
      "declares a language token another configured plugin declared",
      { languages: ["./lang-stub.mjs", "./lang-twin.mjs"] },
      {
        "lang-twin.mjs": stubPluginSource({
          ...LANG_MANIFEST,
          name: "lang-twin",
          languageId: makeLanguageId("stub"),
        }),
      },
      'Plugin "./lang-twin.mjs" cannot be registered: Language id "stub" is already declared by plugin "lang-stub".',
    ],
    [
      "sets its language token on the plugin object, not in its manifest",
      { languages: ["./lang-old.mjs"] },
      {
        "lang-old.mjs": stubPluginSource(
          { ...MANIFEST_WITHOUT_LANGUAGE_ID, name: "lang-old" },
          '  languageId: "old",\n',
        ),
      },
      'Plugin "./lang-old.mjs" cannot be registered: Plugin "lang-old" (type lang) declares no languageId: a lang manifest names the <language> token its Symbol ids open with, e.g. "ts". If the plugin object sets languageId, move it into the manifest.',
    ],
  ])(
    "exits 3 for a plugin that %s, naming its config entry, before writing anything",
    async (_, config, files, says) => {
      await writeStubWorkspace(workspace.root, [], config)
      for (const [path, content] of Object.entries(files)) {
        await writeFileAt(workspace.root, path, content)
      }

      const { code, stdout, stderr } = await runCliIn(workspace.root, ["scan", "--format", "json"])

      expect(code, stderr).toBe(EXIT.GATE)
      expect(stderr).toContain(says)
      expect(stdout).toBe("")
      expect(await pathExists(resolve(workspace.root, DEFAULT_OUTPUT_DIRNAME))).toBe(false)
    },
  )
})
