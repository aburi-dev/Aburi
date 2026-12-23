import { errorFrom } from "@aburi/test-support"
import { PLUGIN_SCHEMA_URL, type PluginManifest } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { parsePluginManifest, RegistryError, VocabRegistry } from "../src/index"
import { effectsManifest, frameworkManifest, langManifest } from "./fixtures/manifests"

function refusal(manifest: unknown): Promise<RegistryError> {
  return errorFrom(RegistryError, () => new VocabRegistry().register(manifest as PluginManifest))
}

const REFUSED = 'Plugin "framework-demo" manifest does not conform to aburi.plugin.v1.json: '

describe("a plugin's manifest outside aburi.plugin.v1.json", () => {
  it.each<[string, object, string]>([
    ["a name with capitals and spaces", { name: "Framework Wide!" }, "/name must match pattern"],
    ["a version that is not semver", { version: "not-semver" }, "/version must match pattern"],
    ["engines that name no range", { engines: {} }, "/engines must have required property 'aburi'"],
    [
      "a field the schema does not know",
      { homepage: "x" },
      '<root> has the unknown property "homepage"',
    ],
    [
      "another schema's URL",
      { $schema: "https://x.dev" },
      `/$schema must be "${PLUGIN_SCHEMA_URL}".`,
    ],
  ])("is refused at registration for %s", async (_, over, detail) => {
    const manifest = { ...frameworkManifest({ name: "framework-demo" }), ...over }
    const error = await refusal(manifest)
    expect(error).toMatchObject({ code: "manifest-invalid", plugins: [manifest.name] })
    expect(error.message).toContain(
      `Plugin "${manifest.name}" manifest does not conform to aburi.plugin.v1.json: `,
    )
    expect(error.message).toContain(detail)
  })

  it.each(["$schema", "engines"] as const)("is refused for leaving out %s", async (field) => {
    const { [field]: _, ...manifest } = frameworkManifest({ name: "framework-demo" })
    const error = await refusal(manifest)
    expect(error.code).toBe("manifest-invalid")
    expect(error.message).toBe(`${REFUSED}<root> must have required property '${field}'.`)
  })

  it("is refused once for everything wrong with it", async () => {
    const manifest = frameworkManifest({
      name: "framework-demo",
      provides: { derivedByPrefixes: ["Wide Thing"] },
    })
    const error = await refusal({ ...manifest, version: "not-semver" })
    expect(error.message).toContain("/version must match pattern")
    expect(error.message).toContain("; /provides/derivedByPrefixes/0 must match pattern")
  })

  it("is held to no type's own rules in a file that leaves out its type", async () => {
    const { type: _, ...manifest } = frameworkManifest({
      provides: { extKindPrefixes: ["framework:demo"], frameworks: ["demo"] },
    })
    const error = await errorFrom(RegistryError, () =>
      parsePluginManifest(JSON.stringify(manifest), "inline"),
    )
    expect(error.message).toBe(
      "Plugin manifest at inline does not conform to aburi.plugin.v1.json: " +
        "<root> must have required property 'type'",
    )
  })

  it.each<[string, object, string]>([
    [
      "an extKind prefix with a capital",
      { extKindPrefixes: ["framework:Demo"] },
      "/extKindPrefixes/0",
    ],
    [
      "a base kind that is no Symbol kind",
      { extKinds: [{ id: "framework:demo:x", baseKind: "widget", description: "d" }] },
      '/extKinds/0/baseKind must be one of "function", ',
    ],
    [
      "a derivedBy prefix with a space",
      { derivedByPrefixes: ["Wide Thing"] },
      "/derivedByPrefixes/0",
    ],
    ["a framework id with a capital", { frameworks: ["Wide"] }, "/frameworks/0"],
    [
      "a prefix written twice",
      { extKindPrefixes: ["framework:demo", "framework:demo"] },
      "/extKindPrefixes must NOT have duplicate items",
    ],
  ])("is refused at registration for %s", async (_, provides, detail) => {
    const manifest = frameworkManifest({ name: "framework-demo" })
    const error = await refusal({ ...manifest, provides: { ...manifest.provides, ...provides } })
    expect(error).toMatchObject({ code: "manifest-invalid", plugins: ["framework-demo"] })
    expect(error.message).toContain(`/provides${detail}`)
  })

  it.each([
    ["a string", "big", "must be integer"],
    ["below the range", 0, "must be >= 16"],
    ["above the range", 4097, "must be <= 4096"],
  ])("is refused for a worker heap that is %s", async (_, wasmHeapPerWorkerMB, detail) => {
    const error = await refusal({ ...langManifest(), capabilities: { wasmHeapPerWorkerMB } })
    expect(error.code).toBe("manifest-invalid")
    expect(error.message).toContain(`/capabilities/wasmHeapPerWorkerMB ${detail}`)
  })

  it("says a language plugin's field does not belong to another type, and nothing of the branch", async () => {
    const error = await refusal({
      ...effectsManifest({ name: "effects-demo" }),
      capabilities: { wasmHeapPerWorkerMB: 64 },
    })
    expect(error.message).toBe(
      'Plugin "effects-demo" manifest does not conform to aburi.plugin.v1.json: ' +
        "/capabilities/wasmHeapPerWorkerMB does not belong to a manifest of this type.",
    )
  })

  it("is accepted from a hint, whose prefixes come from values the config gives it", () => {
    const registry = new VocabRegistry()
    registry.registerHint(
      frameworkManifest({
        name: "hint-acme",
        provides: {
          extKindPrefixes: ["framework:hint:acme.v2"],
          derivedByPrefixes: ["Acme Thing"],
        },
      }),
    )
    expect(registry.findExtKind("framework:hint:acme.v2:controller")?.owner.name).toBe("hint-acme")
    expect(registry.findDerivedByOwner("Acme Thing")?.name).toBe("hint-acme")
  })
})
