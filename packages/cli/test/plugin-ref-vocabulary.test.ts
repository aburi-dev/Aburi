import { readFile } from "node:fs/promises"
import { useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"
import { EXIT, IR_JSON_FILENAME } from "../src"
import { FRAMEWORK_MANIFEST, pluginModuleSource } from "./plugin-fakes"
import { runCliIn } from "./run-cli"
import { defaultOutput, TYPESCRIPT, writeConfig } from "./workspace"

const workspace = useScratchWorkspace("plugin-ref-vocabulary")

beforeEach(async () => {
  await workspace.writeSource("src/app.ts", "export const x = 1\n")
})

async function scanWith(config: Record<string, unknown>) {
  await writeConfig(workspace.root, config)
  const { code, stdout, stderr } = await runCliIn(workspace.root, ["scan", "--no-timestamp"])
  return { code, stderr, output: `${stderr}${stdout}` }
}

async function componentFrameworks(): Promise<unknown> {
  const ir = JSON.parse(
    await readFile(defaultOutput(workspace.root, IR_JSON_FILENAME), "utf8"),
  ) as IR
  return ir.components[0]?.frameworks
}

const appWith = (frameworks: string[]) => ({
  components: [{ id: "app", roots: ["src"], languages: ["ts"], frameworks }],
})

describe("aburi scan — a detector id where a plugin ref belongs", () => {
  it.each([
    [
      "a language id",
      { languages: ["ts"] },
      'Plugin "ts" in "languages" is not a plugin name',
      'Write "lang-typescript".',
    ],
    [
      "a framework id",
      { ...TYPESCRIPT, frameworks: ["nestjs"] },
      'Plugin "nestjs" in "frameworks" is not a plugin name',
      'Write "framework-nestjs".',
    ],
  ])("refuses %s at exit 2, naming the plugin to write", async (_, config, refusal, fix) => {
    const { code, output } = await scanWith(config)

    expect(code, output).toBe(EXIT.INPUT_ERROR)
    expect(output).toContain(refusal)
    expect(output).toContain(fix)
  })
})

describe("aburi scan — a plugin name where a framework id belongs", () => {
  it.each([
    [
      "a loaded plugin",
      { ...TYPESCRIPT, frameworks: ["framework-nestjs"], ...appWith(["framework-nestjs"]) },
      "framework-nestjs",
      'Write "nestjs".',
    ],
    [
      "a first-party plugin that is not loaded",
      { ...TYPESCRIPT, ...appWith(["framework-next"]) },
      "framework-next",
      'Write "nextjs".',
    ],
    [
      "a first-party plugin for two frameworks that is not loaded",
      { ...TYPESCRIPT, ...appWith(["framework-react-router"]) },
      "framework-react-router",
      'Write "react-router" or "remix".',
    ],
    [
      "a first-party language plugin that is not loaded",
      { ...TYPESCRIPT, ...appWith(["lang-python"]) },
      "lang-python",
      "That plugin provides no framework: remove it",
    ],
    [
      "a first-party effects plugin that is not loaded",
      { ...TYPESCRIPT, ...appWith(["effects-prisma"]) },
      "effects-prisma",
      "That plugin provides no framework: remove it",
    ],
  ])(
    "warns about %s, naming the framework id, and keeps the value",
    async (_, config, value, fix) => {
      const { code, output } = await scanWith(config)

      expect(code, output).toBe(EXIT.SUCCESS)
      expect(output).toContain(
        `Component "app" lists "${value}" in frameworks, which names a plugin, not a framework`,
      )
      expect(output).toContain(fix)
      expect(await componentFrameworks()).toEqual([value])
    },
  )

  it("says nothing about framework ids, hyphenated or provided by no plugin", async () => {
    const { code, output } = await scanWith({
      ...TYPESCRIPT,
      frameworks: ["framework-nestjs"],
      frameworkHints: [{ name: "acme-rpc", decorators: {} }],
      ...appWith(["nestjs", "acme-rpc", "vue"]),
    })

    expect(code, output).toBe(EXIT.SUCCESS)
    expect(output).not.toContain("names a plugin")
  })

  it("says nothing when the plugin's name is also the framework it provides", async () => {
    await workspace.writeSource(
      "plugins/acme.mjs",
      pluginModuleSource(
        {
          ...FRAMEWORK_MANIFEST,
          name: "acme-rpc",
          provides: { ...FRAMEWORK_MANIFEST.provides, frameworks: ["acme-rpc"] },
        },
        `  async init() {},
  classifySymbol() {
    return null
  },`,
      ),
    )

    const { code, output } = await scanWith({
      ...TYPESCRIPT,
      frameworks: ["./plugins/acme.mjs"],
      ...appWith(["acme-rpc"]),
    })

    expect(code, output).toBe(EXIT.SUCCESS)
    expect(output).not.toContain("names a plugin")
  })
})

const nothingNamed = (value: string, leftOut: string) =>
  `⚠ Component "app" lists "${value}" in frameworks, which no loaded plugin provides and detection never records, and the list leaves these plugins out of its files: ${leftOut}. Write the id the framework's plugin provides, or remove the value.`

describe("aburi scan — a frameworks value that names nothing", () => {
  const NEXT_AND_REACT = { ...TYPESCRIPT, frameworks: ["framework-next", "framework-react"] }

  it.each<[string, Record<string, unknown>, string[]]>([
    [
      "warns about a misspelled framework id, naming every plugin the list leaves out",
      { ...NEXT_AND_REACT, ...appWith(["reactjs"]) },
      [nothingNamed("reactjs", "framework-next, framework-react")],
    ],
    [
      "warns about a package's name",
      { ...NEXT_AND_REACT, ...appWith(["next"]) },
      [nothingNamed("next", "framework-next, framework-react")],
    ],
    [
      "warns about a value beside a framework id, naming the plugins the whole list leaves out",
      { ...NEXT_AND_REACT, ...appWith(["react", "graphql"]) },
      [nothingNamed("graphql", "framework-next")],
    ],
    [
      "says nothing about a value in a list that leaves no loaded plugin out",
      { ...TYPESCRIPT, frameworks: ["framework-react"], ...appWith(["react", "graphql"]) },
      [],
    ],
    [
      "says a first-party plugin's name is one, and not that it names nothing",
      { ...NEXT_AND_REACT, ...appWith(["react", "effects-prisma"]) },
      [
        '⚠ Component "app" lists "effects-prisma" in frameworks, which names a plugin, not a framework; the IR carries it as written. That plugin provides no framework: remove it, or write the framework id the component is built on.',
      ],
    ],
    [
      "says nothing about a framework id detection records, nor one built on another",
      { ...NEXT_AND_REACT, ...appWith(["nextjs", "vue"]) },
      [],
    ],
    [
      "says nothing about a framework a frameworkHints entry provides",
      {
        ...NEXT_AND_REACT,
        frameworkHints: [{ name: "acme-rpc", decorators: {} }],
        ...appWith(["react", "acme-rpc"]),
      },
      [],
    ],
    [
      "says nothing about a framework a loaded language plugin's detector records",
      {
        languages: ["lang-typescript", "lang-python"],
        frameworks: ["framework-react"],
        ...appWith(["fastapi"]),
      },
      [],
    ],
    [
      "warns about one a language plugin that is not loaded would record",
      { ...TYPESCRIPT, frameworks: ["framework-react"], ...appWith(["fastapi"]) },
      [nothingNamed("fastapi", "framework-react")],
    ],
  ])("%s, on stderr alone, and exits 0", async (_, config, expected) => {
    const { code, stderr, output } = await scanWith(config)

    expect(code, output).toBe(EXIT.SUCCESS)
    expect(stderr.split("\n").filter((line) => line.includes("in frameworks"))).toEqual(expected)
  })

  it("warns about a misspelled id of a framework a configured plugin detects", async () => {
    await workspace.writeSource(
      "plugins/elysia.mjs",
      pluginModuleSource(
        {
          ...FRAMEWORK_MANIFEST,
          name: "framework-elysia",
          provides: {
            ...FRAMEWORK_MANIFEST.provides,
            frameworks: ["elysia"],
            frameworkDetection: [{ dependency: "elysia", framework: "elysia" }],
          },
        },
        "  init: async () => {},\n  classifySymbol: () => null,",
      ),
    )

    const { code, stderr, output } = await scanWith({
      ...TYPESCRIPT,
      frameworks: ["./plugins/elysia.mjs"],
      ...appWith(["elysa"]),
    })

    expect(code, output).toBe(EXIT.SUCCESS)
    expect(stderr.split("\n").filter((line) => line.includes("in frameworks"))).toEqual([
      nothingNamed("elysa", "framework-elysia"),
    ])
  })
})

const unmatched = (key: string, loaded: string) =>
  `⚠ pluginOptions["${key}"] names no loaded plugin (loaded: ${loaded}).`
const hint = (key: string, entry: string) =>
  `⚠ pluginOptions["${key}"] names the plugin built from the frameworkHints entry "${entry}", which takes no options; write its rules in that entry.`

describe("aburi scan — pluginOptions keys and the plugins it loaded", () => {
  const PRISMA = { ...TYPESCRIPT, effects: ["effects-prisma"] }

  it.each([
    [
      "warns about a misspelled plugin name",
      { ...PRISMA, pluginOptions: { "effects-prsima": {} } },
      [unmatched("effects-prsima", "lang-typescript, effects-prisma")],
    ],
    [
      "warns about a plugin no list enables",
      { ...TYPESCRIPT, pluginOptions: { "effects-prisma": {} } },
      [unmatched("effects-prisma", "lang-typescript")],
    ],
    [
      "warns about each of several keys, in config order, and not the one that matches",
      {
        ...PRISMA,
        pluginOptions: { "framework-nestjs": {}, "effects-prisma": {}, "effects-pino": {} },
      },
      [
        unmatched("framework-nestjs", "lang-typescript, effects-prisma"),
        unmatched("effects-pino", "lang-typescript, effects-prisma"),
      ],
    ],
    [
      "says nothing about a loaded plugin's name",
      { ...PRISMA, pluginOptions: { "effects-prisma": {} } },
      [],
    ],
    [
      "lists the plugins in load order, the frameworkHints entries' last, and sends options for each entry's plugin to that entry, in config order",
      {
        ...PRISMA,
        frameworks: ["framework-nestjs"],
        frameworkHints: [
          { name: "acme", decorators: {} },
          { name: "beta", decorators: {} },
        ],
        pluginOptions: { "hint-beta": {}, "effects-prsima": {}, "hint-acme": {} },
      },
      [
        hint("hint-beta", "beta"),
        unmatched(
          "effects-prsima",
          "lang-typescript, framework-nestjs, effects-prisma, hint-acme, hint-beta",
        ),
        hint("hint-acme", "acme"),
      ],
    ],
    [
      "names no frameworkHints entry for a key that only looks like one",
      { ...PRISMA, pluginOptions: { "hint-acme": {} } },
      [unmatched("hint-acme", "lang-typescript, effects-prisma")],
    ],
  ])("%s, on stderr alone, and exits 0", async (_, config, expected) => {
    const { code, stderr, output } = await scanWith(config)

    expect(code, output).toBe(EXIT.SUCCESS)
    expect(stderr).toBe(expected.map((line) => `${line}\n`).join(""))
  })
})

describe("aburi explain — pluginOptions keys, through the scan it runs", () => {
  it("says each line once, unlabelled, in config order, and answers", async () => {
    await writeConfig(workspace.root, {
      ...TYPESCRIPT,
      frameworkHints: [{ name: "acme", decorators: {} }],
      pluginOptions: { "hint-acme": {}, "effects-prsima": {} },
    })

    const { code, stdout, stderr } = await runCliIn(workspace.root, ["explain", "x"])

    expect(code, stderr).toBe(EXIT.SUCCESS)
    expect(stderr).toBe(
      [hint("hint-acme", "acme"), unmatched("effects-prsima", "lang-typescript, hint-acme")]
        .map((line) => `${line}\n`)
        .join(""),
    )
    expect(stdout).toContain("# `x`")
  })
})
