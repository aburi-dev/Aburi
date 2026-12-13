import { readFile } from "node:fs/promises"
import { makeLanguageId } from "@aburi/core"
import { useScratchWorkspace } from "@aburi/test-support"
import type { IR, LangManifest } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { type DoctorResult, EXIT, IR_JSON_FILENAME } from "../src"
import { LANG_MANIFEST } from "./plugin-fakes"
import { runCliIn } from "./run-cli"
import { stubPluginSource } from "./stub-language"
import { defaultOutput, writeConfig, writeFileAt, writePackageJson } from "./workspace"

const workspace = useScratchWorkspace("plugin-workspace-detection")

const MANIFEST: LangManifest = {
  ...LANG_MANIFEST,
  name: "lang-stub",
  languageId: makeLanguageId("stub"),
  provides: {
    ...LANG_MANIFEST.provides,
    workspaceDetectors: [{ tool: "cargo", markers: ["Cargo.toml"] }],
  },
}

const CRATES = [
  {
    root: "crates/core",
    manifest: "crates/core/Cargo.toml",
    name: "core-lib",
    publicApi: ["crates/core/src/lib.stub"],
  },
  { root: "crates/cli", manifest: "crates/cli/Cargo.toml" },
]

/** A Cargo workspace of two crates, scanned by the stub language whose detector runs `detect`. */
async function writeCargoWorkspace(detect: string): Promise<void> {
  await writePackageJson(workspace.root, { name: "root", private: true })
  await writeFileAt(workspace.root, "Cargo.toml", '[workspace]\nmembers = ["crates/*"]\n')
  await writeFileAt(
    workspace.root,
    "lang-stub.mjs",
    stubPluginSource(MANIFEST, `  detectWorkspaces: async (ctx) => {\n${detect}\n  },\n`),
  )
  await writeConfig(workspace.root, { languages: ["./lang-stub.mjs"] })
  for (const { root } of CRATES) {
    await writeFileAt(workspace.root, `${root}/Cargo.toml`, "[package]\n")
    await writeFileAt(workspace.root, `${root}/src/lib.stub`, "x")
  }
}

describe("aburi scan with a language plugin that detects its own workspaces", () => {
  it("records each member as a Component and the plugin's tool as a manager", async () => {
    await writeCargoWorkspace(
      `    if (ctx.tools.join() !== "cargo") throw new Error("asked about " + ctx.tools.join())
    return [{ tool: "cargo", manifest: "Cargo.toml", patterns: ["crates/*"], members: ${JSON.stringify(CRATES)} }]`,
    )

    const { code, stdout, stderr } = await runCliIn(workspace.root, ["scan", "--no-timestamp"])

    expect(code, `${stderr}${stdout}`).toBe(EXIT.SUCCESS)
    const ir = JSON.parse(
      await readFile(defaultOutput(workspace.root, IR_JSON_FILENAME), "utf8"),
    ) as IR
    expect(ir.workspace.managers).toEqual([{ tool: "cargo", roots: ["crates/cli", "crates/core"] }])
    expect(ir.components.map(({ id, roots, publicApi }) => ({ id, roots, publicApi }))).toEqual([
      { id: "cli", roots: ["crates/cli"], publicApi: undefined },
      { id: "core-lib", roots: ["crates/core"], publicApi: ["crates/core/src/lib.stub"] },
    ])
    expect(
      Object.fromEntries(ir.symbols.map((symbol) => [symbol.source.file, symbol.component])),
    ).toMatchObject({ "crates/cli/src/lib.stub": "cli", "crates/core/src/lib.stub": "core-lib" })
  })

  it.each([
    [
      "a detector that throws",
      '    throw new Error("Cargo.toml: expected a table")',
      'Language plugin "lang-stub" failed to detect workspaces: Cargo.toml: expected a table',
    ],
    [
      "an answer naming a tool the plugin does not declare",
      '    return [{ tool: "go", manifest: "go.work", members: [] }]',
      'Language plugin "lang-stub" answered detectWorkspaces with something Aburi cannot use: ' +
        'workspace 0 is for tool "go", which it was not asked about (it was asked about cargo).',
    ],
  ])("fails as a plugin error on %s, writing no IR", async (_case, detect, says) => {
    await writeCargoWorkspace(detect)

    const { code, stderr } = await runCliIn(workspace.root, ["scan", "--no-timestamp"])

    expect(code).toBe(EXIT.GATE)
    expect(stderr).toContain(says)
    await expect(
      readFile(defaultOutput(workspace.root, IR_JSON_FILENAME), "utf8"),
    ).rejects.toMatchObject({ code: "ENOENT" })
  })
})

describe("aburi doctor with a language plugin that detects its own workspaces", () => {
  it("resolves the components a scan records and reads the dependencies of their manifests", async () => {
    await writeCargoWorkspace(
      `    return [{ tool: "cargo", manifest: "Cargo.toml", patterns: ["crates/*"], members: ${JSON.stringify(CRATES)} }]`,
    )
    await writePackageJson(`${workspace.root}/crates/core`, {
      name: "core-bindings",
      dependencies: { "@prisma/client": "^5.0.0" },
    })

    const { stdout } = await runCliIn(workspace.root, ["doctor", "--json"])

    const { results } = JSON.parse(stdout) as { results: DoctorResult[] }
    expect(
      results
        .filter(({ check }) => check === "components" || check === "effects")
        .map(({ status, message }) => `${status}: ${message}`),
    ).toEqual([
      "pass: 2 component(s), detected: cli, core-bindings",
      'warn: The workspace depends on @prisma/client, which "effects-prisma" reads, and the config does not list it, so a scan attributes no effect to that library. Add "effects-prisma" to effects.',
    ])
  })
})
