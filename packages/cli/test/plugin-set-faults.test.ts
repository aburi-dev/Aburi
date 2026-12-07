import { readFile } from "node:fs/promises"
import { commitAll, initRepository, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { DIFF_JSON_FILENAME, EXIT, IR_JSON_FILENAME } from "../src"
import { pathExists } from "../src/fs-probe"
import { EFFECTS_MANIFEST, pluginModuleSource } from "./plugin-fakes"
import { runCliIn } from "./run-cli"
import { defaultOutput, TYPESCRIPT, writeConfig } from "./workspace"

const workspace = useScratchWorkspace("plugin-set-faults")

const REFUSE_THROUGH_REGISTRY = `ctx.registry.assertEffectDeclared("x-foo:write", "effects-foo")
    return null`

const REFUSED = 'Effect id "x-foo:write" is not declared by any registered plugin.'

/** A TypeScript workspace making one call, which an effects plugin running `classify` sees. */
async function writeWorkspace(classify: string, init = "async () => {}"): Promise<void> {
  // The plugin's module sits in the workspace, but is none of its sources.
  await writeConfig(workspace.root, {
    ...TYPESCRIPT,
    effects: ["./effects-foo.mjs"],
    ignore: ["effects-foo.mjs"],
  })
  await workspace.writeSource("src/a.ts", "function g() {}\nexport function f() {\n  g()\n}\n")
  await workspace.writeSource(
    "effects-foo.mjs",
    pluginModuleSource(
      { ...EFFECTS_MANIFEST, name: "effects-foo" },
      `  init: ${init},
  classify: (call, ctx) => {
    ${classify}
  },`,
    ),
  )
}

describe("aburi scan — a fault in the plugin set raised while classifying", () => {
  it.each<[string, string, string[], string]>([
    [
      "a value the plugin refuses through the registry it is handed",
      REFUSE_THROUGH_REGISTRY,
      [],
      REFUSED,
    ],
    [
      "the same refusal under --discover, which the registry does not read",
      REFUSE_THROUGH_REGISTRY,
      ["--discover"],
      REFUSED,
    ],
    [
      "a Promise returned from classify",
      "return Promise.resolve(null)",
      [],
      'Effect plugin "effects-foo" returned a Promise from classify()',
    ],
  ])("exits 3 for %s, with its message, writing nothing", async (_, classify, flags, says) => {
    await writeWorkspace(classify)

    const { code, stdout, stderr } = await runCliIn(workspace.root, [
      "scan",
      "--format",
      "json",
      ...flags,
    ])

    expect(code, stderr).toBe(EXIT.GATE)
    expect(stderr).toContain(says)
    expect(stdout).toBe("")
    expect(await pathExists(defaultOutput(workspace.root, IR_JSON_FILENAME))).toBe(false)
  })

  it("exits 0 for the same plugin classifying the call as nothing", async () => {
    await writeWorkspace("return null")

    const { code, stderr } = await runCliIn(workspace.root, ["scan", "--format", "json"])

    expect(code, stderr).toBe(EXIT.SUCCESS)
    expect(await pathExists(defaultOutput(workspace.root, IR_JSON_FILENAME))).toBe(true)
  })
})

describe("aburi scan — a bug in an effects plugin's classify", () => {
  it("exits 0 with the call left in calls[], and says which call the plugin threw on", async () => {
    await writeWorkspace(`throw new TypeError("cannot read 'segments'")`)

    const { code, stderr } = await runCliIn(workspace.root, ["scan", "--format", "json"])
    const ir = JSON.parse(
      await readFile(defaultOutput(workspace.root, IR_JSON_FILENAME), "utf8"),
    ) as IR

    expect(code, stderr).toBe(EXIT.SUCCESS)
    expect(ir.symbols.find((symbol) => symbol.id === "ts:src/a.ts#f")).toMatchObject({
      calls: [{ target: "g", line: 3 }],
      effects: [],
    })
    expect(ir.stats.effectClassifyFailures).toEqual([
      { plugin: "effects-foo", symbolId: "ts:src/a.ts#f", target: "g", line: 3 },
    ])
    expect(stderr).toBe(
      [
        "warn: Plugin effects-foo threw classifying g at src/a.ts:3: cannot read 'segments'. Read as the plugin's null; the next plugin is asked.",
        "⚠ 1 effect-plugin throw(s) or non-object answer(s) were read as the plugin's null, and the next plugin was asked. Each plugin's first is below.",
        "    effects-foo (1) — src/a.ts:3 g: cannot read 'segments'",
        "",
      ].join("\n"),
    )
  })

  it("exits 3 withdrawing the file for a throw carrying an input guard's code", async () => {
    await writeWorkspace(
      `throw Object.assign(new Error("effects-foo (src/a.ts): unnormalized"), { code: "unnormalized-callee" })`,
    )

    const { code, stderr } = await runCliIn(workspace.root, ["scan", "--format", "json"])
    const ir = JSON.parse(
      await readFile(defaultOutput(workspace.root, IR_JSON_FILENAME), "utf8"),
    ) as IR

    expect(code, stderr).toBe(EXIT.GATE)
    expect(ir.stats.skippedFiles).toEqual([{ path: "src/a.ts", reason: "extraction-failed" }])
    expect(stderr).toContain("effects-foo (src/a.ts): unnormalized")
    expect(stderr).not.toContain("Read as the plugin's null")
  })

  it("says the same at --concurrency 2 as at --concurrency 1", async () => {
    await writeWorkspace(`throw new TypeError("cannot read 'segments'")`)
    for (const name of ["b", "c", "d"]) {
      await workspace.writeSource(
        `src/${name}.ts`,
        `function g() {}\nexport function ${name}() {\n  g()\n}\n`,
      )
    }

    const said: string[] = []
    for (const concurrency of ["1", "2"]) {
      const { code, stderr } = await runCliIn(workspace.root, [
        "scan",
        "--format",
        "json",
        "--concurrency",
        concurrency,
        "--output-dir",
        `out-${concurrency}`,
      ])
      expect(code, stderr).toBe(EXIT.SUCCESS)
      said.push(stderr)
    }

    expect(said[1]).toBe(said[0])
    expect(said[0]).toContain("⚠ 4 effect-plugin throw(s) or non-object answer(s)")
  })
})

describe("aburi scan — a plugin whose init fails", () => {
  it("exits 3 naming the plugin and its reason, writing nothing", async () => {
    await writeWorkspace("return null", 'async () => { throw new Error("python3 is not on PATH") }')

    const { code, stdout, stderr } = await runCliIn(workspace.root, ["scan", "--format", "json"])

    expect(code, stderr).toBe(EXIT.GATE)
    expect(stderr).toContain('Plugin "effects-foo" failed to initialize: python3 is not on PATH')
    expect(stdout).toBe("")
    expect(await pathExists(defaultOutput(workspace.root, IR_JSON_FILENAME))).toBe(false)
  })
})

describe("every command that scans — a value refused through a plugin's registry", () => {
  it.each([
    ["aburi explain", ["explain", "f"], IR_JSON_FILENAME],
    ["aburi diff", ["diff", "main..HEAD"], DIFF_JSON_FILENAME],
  ])("%s exits 3, with the refusal's message, writing nothing", async (_, argv, filename) => {
    await writeWorkspace(REFUSE_THROUGH_REGISTRY)
    await initRepository(workspace.root)
    await commitAll(workspace.root)

    const { code, stdout, stderr } = await runCliIn(workspace.root, argv)

    expect(code, stderr).toBe(EXIT.GATE)
    expect(stderr).toContain(REFUSED)
    expect(stdout).toBe("")
    expect(await pathExists(defaultOutput(workspace.root, filename))).toBe(false)
  })
})
