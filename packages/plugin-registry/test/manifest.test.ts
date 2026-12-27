import { join } from "node:path"
import { errorFrom, useScratchWorkspace } from "@aburi/test-support"
import type { ExitCall, FrameworkDetection, PluginManifest, WorkspaceDetector } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { loadPluginManifest, parsePluginManifest, RegistryError } from "../src/index"
import { effectsManifest, frameworkManifest, langManifest } from "./fixtures/manifests"

const VALID_MANIFEST = `{
  // valid effects plugin
  "$schema": "https://aburi.dev/schema/aburi.plugin.v1.json",
  "name": "effects-foo",
  "version": "1.0.0",
  "type": "effects",
  "xPrefix": "foo",
  "engines": { "aburi": "^1.0.0" },
  "provides": {
    "effects": [
      { "id": "x-foo:write", "description": "write something" }
    ],
    "effectPrefixes": [],
    "extKinds": [],
    "extKindPrefixes": [],
    "derivedByPrefixes": ["effects-plugin:foo"],
    "frameworks": [],
  }
}`

/** A framework manifest holding `entry` as its one exitCalls entry, whatever its shape. */
function withExitCall(entry: object): PluginManifest {
  const m = frameworkManifest()
  return { ...m, provides: { ...m.provides, exitCalls: [entry as ExitCall] } }
}

/** A framework manifest providing `elysia` and detecting it through `entry`, whatever its shape. */
function withDetection(entry: object, over: Parameters<typeof frameworkManifest>[0] = {}) {
  const m = frameworkManifest(over)
  return {
    ...m,
    provides: {
      ...m.provides,
      frameworks: ["elysia"],
      frameworkDetection: [entry as FrameworkDetection],
    },
  }
}

/** A lang manifest holding `entry` as its one workspaceDetectors entry, whatever its shape. */
function withWorkspaceDetector(entry: object): PluginManifest {
  const m = langManifest()
  return { ...m, provides: { ...m.provides, workspaceDetectors: [entry as WorkspaceDetector] } }
}

function refusalOf(text: string): Promise<RegistryError> {
  return errorFrom(RegistryError, () => parsePluginManifest(text, "inline"))
}

describe("parsePluginManifest", () => {
  it("accepts JSONC with comments and trailing commas", () => {
    const m = parsePluginManifest(VALID_MANIFEST, "inline")
    expect(m.name).toBe("effects-foo")
    expect(m.type).toBe("effects")
  })

  it("accepts a lang manifest that declares no languageId, which the registry then requires", () => {
    const { languageId: _, ...written } = langManifest()
    expect(parsePluginManifest(JSON.stringify(written), "inline").languageId).toBeUndefined()
  })

  it.each(["@vscode/tree-sitter-wasm@0.3.1", "@oxc-project/parser@2.1.0+sha.abc123"])(
    "accepts a lang manifest whose grammarRevision is %s",
    (grammarRevision) => {
      const manifest = langManifest({ grammarRevision })
      expect(parsePluginManifest(JSON.stringify(manifest), "inline").grammarRevision).toBe(
        grammarRevision,
      )
    },
  )

  it.each([
    ["lang", langManifest],
    ["effects", effectsManifest],
    ["framework", frameworkManifest],
  ] as const)("accepts a %s manifest declaring exitCalls", (_type, manifest) => {
    const exitCalls = [{ module: "next/navigation", exports: ["redirect", "default"] }]
    const written = JSON.stringify(manifest({ provides: { exitCalls } }))
    expect(parsePluginManifest(written, "inline").provides.exitCalls).toEqual(exitCalls)
  })

  it.each<[string, object]>([
    ["elysia", { dependency: "elysia", framework: "elysia" }],
    ["@elysiajs/eden", { dependency: "@elysiajs/eden", framework: "elysia" }],
    ["JSONStream", { dependency: "JSONStream", framework: "elysia" }],
    ["elysia, built on bun", { dependency: "elysia", framework: "elysia", implies: ["bun"] }],
  ])("accepts a framework manifest detecting its framework through %s", (_case, entry) => {
    const written = JSON.stringify(withDetection(entry))
    expect(parsePluginManifest(written, "inline").provides.frameworkDetection).toEqual([entry])
  })

  it("accepts a lang manifest declaring workspaceDetectors", () => {
    const workspaceDetectors = [
      { tool: "go-work", markers: ["go.work", ".go-workspace"] },
      { tool: "go", markers: ["go.mod"], search: true, frameworks: ["gin", "react-router"] },
    ]
    const written = JSON.stringify(langManifest({ provides: { workspaceDetectors } }))
    expect(parsePluginManifest(written, "inline").provides.workspaceDetectors).toEqual(
      workspaceDetectors,
    )
  })

  it("accepts a manifest naming the host the schema was served from before aburi.dev", () => {
    const earlier = "https://aburi.kage1020.com/schema/aburi.plugin.v1.json"
    const manifest = { ...langManifest(), $schema: earlier }
    expect(parsePluginManifest(JSON.stringify(manifest), "inline").$schema).toBe(earlier)
  })

  it.each([
    ["text that is not JSONC", "{not json"],
    ["two byte order marks", `\uFEFF\uFEFF${VALID_MANIFEST}`],
    ["a byte order mark after the first character", `{\uFEFF "name": "effects-foo" }`],
  ])("refuses %s, saying where", async (_, text) => {
    const caught = await refusalOf(text)
    expect(caught).toMatchObject({ code: "manifest-parse-failed", plugins: [] })
    expect(caught.message).toMatch(
      /^Plugin manifest at inline is not valid JSONC: .* at offset \d+/,
    )
  })

  it.each([
    ["a wrong $schema", { ...langManifest(), $schema: "https://example.com/wrong" }],
    [
      "a lang plugin declaring x-* effects",
      langManifest({ provides: { effects: [{ id: "x-foo:read", description: "x" }] } }),
    ],
    ["a languageId outside the token grammar", langManifest({ languageId: "TS" })],
    ["an effects plugin declaring a languageId", { ...effectsManifest(), languageId: "ts" }],
    ["a framework plugin declaring a languageId", { ...frameworkManifest(), languageId: "ts" }],
    ["a grammarRevision with no version", langManifest({ grammarRevision: "tree-sitter-ts" })],
    ["a null grammarRevision", { ...langManifest(), grammarRevision: null }],
    [
      "an effects plugin declaring a grammarRevision",
      { ...effectsManifest(), grammarRevision: "tree-sitter-sql@1.0.0" },
    ],
    [
      "a framework plugin declaring a grammarRevision",
      { ...frameworkManifest(), grammarRevision: "tree-sitter-sql@1.0.0" },
    ],
    ["an exitCalls entry with an empty module", withExitCall({ module: "", exports: ["a"] })],
    ["an exitCalls entry exporting nothing", withExitCall({ module: "m", exports: [] })],
    ["an exitCalls entry with an empty export", withExitCall({ module: "m", exports: [""] })],
    [
      "an exitCalls entry naming an export twice",
      withExitCall({ module: "m", exports: ["a", "a"] }),
    ],
    [
      "an exitCalls entry with a key the schema does not name",
      withExitCall({ module: "m", exports: ["a"], returns: false }),
    ],
    [
      "a lang plugin declaring frameworkDetection",
      langManifest({ provides: { frameworkDetection: [{ dependency: "a", framework: "a" }] } }),
    ],
    [
      "an effects plugin declaring frameworkDetection",
      effectsManifest({ provides: { frameworkDetection: [{ dependency: "a", framework: "a" }] } }),
    ],
    [
      "a detected dependency with a space",
      withDetection({ dependency: "my app", framework: "elysia" }),
    ],
    [
      "a detected dependency that is a bare scope",
      withDetection({ dependency: "@elysiajs", framework: "elysia" }),
    ],
    [
      "a detected dependency with a subpath",
      withDetection({ dependency: "elysia/ws", framework: "elysia" }),
    ],
    ["a detection entry with no framework", withDetection({ dependency: "elysia" })],
    [
      "a detected framework outside the id grammar",
      withDetection({ dependency: "elysia", framework: "Elysia" }),
    ],
    ...["elysia@^1.0.0", "@elysiajs/eden@1", "npm:elysia", ""].map(
      (dependency): [string, PluginManifest] => [
        `a detected dependency spelled ${JSON.stringify(dependency)}`,
        withDetection({ dependency, framework: "elysia" }),
      ],
    ),
    [
      "a detection entry implying a framework outside the id grammar",
      withDetection({ dependency: "elysia", framework: "elysia", implies: ["Bun"] }),
    ],
    [
      "a detection entry implying one framework twice",
      withDetection({ dependency: "elysia", framework: "elysia", implies: ["bun", "bun"] }),
    ],
    [
      "one detection entry twice",
      (() => {
        const m = withDetection({ dependency: "elysia", framework: "elysia" })
        const [entry] = m.provides.frameworkDetection
        return { ...m, provides: { ...m.provides, frameworkDetection: [entry, entry] } }
      })(),
    ],
    [
      "a detection entry with a key the schema does not name",
      withDetection({ dependency: "elysia", framework: "elysia", via: "dependencies" }),
    ],
    ...[["Axum"], ["axum", "axum"]].map((frameworks): [string, PluginManifest] => [
      `a workspace detector recording ${JSON.stringify(frameworks)}`,
      withWorkspaceDetector({ tool: "cargo", markers: ["Cargo.toml"], frameworks }),
    ]),
    [
      "an effects plugin declaring workspaceDetectors",
      effectsManifest({ provides: { workspaceDetectors: [{ tool: "a", markers: ["a"] }] } }),
    ],
    [
      "a framework plugin declaring workspaceDetectors",
      frameworkManifest({ provides: { workspaceDetectors: [{ tool: "a", markers: ["a"] }] } }),
    ],
    [
      "a workspace tool outside the id grammar",
      withWorkspaceDetector({ tool: "Cargo", markers: ["Cargo.toml"] }),
    ],
    ["a workspace detector with no markers", withWorkspaceDetector({ tool: "cargo", markers: [] })],
    ["a marker with a slash", withWorkspaceDetector({ tool: "c", markers: ["crates/Cargo.toml"] })],
    ["a marker with a backslash", withWorkspaceDetector({ tool: "c", markers: ["crates\\c"] })],
    ["a marker that is a glob", withWorkspaceDetector({ tool: "cargo", markers: ["*.toml"] })],
    ["a marker that is ..", withWorkspaceDetector({ tool: "cargo", markers: [".."] })],
    [
      "a marker named twice",
      withWorkspaceDetector({ tool: "cargo", markers: ["Cargo.toml", "Cargo.toml"] }),
    ],
    [
      "a search that is no boolean",
      withWorkspaceDetector({ tool: "cargo", markers: ["Cargo.toml"], search: "yes" }),
    ],
    [
      "a workspace detector with a key the schema does not name",
      withWorkspaceDetector({ tool: "cargo", markers: ["Cargo.toml"], depth: 1 }),
    ],
  ])("refuses %s against the schema, naming the plugin and carrying ajv's errors", async (_, m) => {
    const caught = await refusalOf(JSON.stringify(m))
    expect(caught).toMatchObject({ code: "manifest-invalid", plugins: [m.name] })
    expect(caught.message).toMatch(/^Plugin manifest at inline does not conform to /)
    expect(Array.isArray(caught.cause)).toBe(true)
  })
})

describe("parsePluginManifest given a key named twice in one object", () => {
  it("refuses a second name, naming no plugin, before the schema runs", async () => {
    const caught = await refusalOf(`{ "name": "effects-foo", "name": "effects-bar" }`)
    expect(caught).toMatchObject({ code: "manifest-invalid", plugins: [] })
    expect(caught.message).toBe(
      'Plugin manifest at inline names "name" twice in the top-level object (again at line 1, column 26)',
    )
    expect(caught.cause).toMatchObject({ kind: "repeated", key: "name", owner: [] })
  })

  it("refuses a name repeated after a nested object closes", async () => {
    const text = VALID_MANIFEST.replace(
      '"engines": { "aburi": "^1.0.0" },',
      '"engines": { "aburi": "^1.0.0" },\n  "name": "effects-bar",',
    )
    expect((await refusalOf(text)).cause).toMatchObject({ key: "name", owner: [] })
  })

  it("refuses one inside a nested array element", async () => {
    const caught = await refusalOf(
      `{ "provides": { "effects": [{ "id": "x-a:b", "id": "x-a:c" }] } }`,
    )
    expect(caught.cause).toMatchObject({ key: "id", owner: ["provides", "effects", 0] })
  })

  it("refuses __proto__", async () => {
    const caught = await refusalOf(`{ "__proto__": {} }`)
    expect(caught.cause).toMatchObject({ kind: "prototype-key", key: "__proto__", owner: [] })
    expect(caught.message).toMatch(/never becomes a key the schema can see$/)
  })

  it("reports the repeat, not the schema failure, when a manifest has both", async () => {
    const text = VALID_MANIFEST.replace(
      '"name": "effects-foo",',
      '"name": "effects-foo",\n  "name": "effects-bar",',
    ).replace('"type": "effects",', '"type": "bogus",')
    const caught = await refusalOf(text)
    expect(caught.plugins).toEqual([])
    expect(caught.cause).toMatchObject({ key: "name" })
    expect(caught.message).not.toMatch(/does not conform/)
  })

  it("reports the syntax error, not the repeat, when a manifest has both", async () => {
    expect((await refusalOf(`{ "name": "a", "name": "b", "x": }`)).code).toBe(
      "manifest-parse-failed",
    )
  })

  it("lets two objects use the same key", () => {
    const text = VALID_MANIFEST.replace(
      '{ "id": "x-foo:write", "description": "write something" }',
      '{ "id": "x-foo:write", "description": "write" }, { "id": "x-foo:read", "description": "read" }',
    )
    expect(parsePluginManifest(text, "inline").provides.effects).toHaveLength(2)
  })
})

describe("loadPluginManifest", () => {
  const scratch = useScratchWorkspace("registry-manifest")

  it.each([
    ["", VALID_MANIFEST],
    [" that opens with a byte order mark", `\uFEFF${VALID_MANIFEST}`],
  ])("reads a manifest%s from disk", async (_, text) => {
    await scratch.writeSource("aburi-plugin.json", text)
    expect((await loadPluginManifest(join(scratch.root, "aburi-plugin.json"))).name).toBe(
      "effects-foo",
    )
  })

  it.each([
    ["is not there", "missing.json", "ENOENT"],
    ["is a directory", ".", "EISDIR"],
  ])("refuses a path that %s, naming the errno", async (_, name, errno) => {
    await expect(loadPluginManifest(join(scratch.root, name))).rejects.toMatchObject({
      code: "manifest-read-failed",
      plugins: [],
      message: expect.stringContaining(`(${errno})`),
    })
  })
})
