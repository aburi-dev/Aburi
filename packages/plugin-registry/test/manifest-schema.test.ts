import { errorFrom } from "@aburi/test-support"
import type { PluginManifest } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { RegistryError, VocabRegistry } from "../src/index"
import { effectsManifest, frameworkManifest, langManifest } from "./fixtures/manifests"

function refusal(manifest: unknown): Promise<RegistryError> {
  return errorFrom(RegistryError, () => new VocabRegistry().register(manifest as PluginManifest))
}

const thing = (id: string, baseKind = "class") => ({ id, baseKind, description: "d" })

describe("a plugin's manifest outside aburi.plugin.v1.json", () => {
  it.each<[string, object, string]>([
    ["a name with capitals and spaces", { name: "Framework Wide!" }, "/name must match pattern"],
    ["a version that is not semver", { version: "not-semver" }, "/version must match pattern"],
    ["engines that name no range", { engines: {} }, "/engines must have required property 'aburi'"],
    ["a field the schema does not know", { homepage: "x" }, 'unknown property "homepage"'],
    ["another schema's URL", { $schema: "https://x.dev" }, "/$schema must be one of"],
  ])("is refused at registration for %s", async (_, over, detail) => {
    const manifest = { ...frameworkManifest({ name: "framework-demo" }), ...over }
    const error = await refusal(manifest)
    expect(error).toMatchObject({ code: "manifest-invalid", plugins: [manifest.name] })
    expect(error.message).toContain(
      `Plugin "${manifest.name}" manifest does not conform to aburi.plugin.v1.json: `,
    )
    expect(error.message).toContain(detail)
  })

  it.each<[string, object, string]>([
    ["an extKind prefix of one segment", { extKindPrefixes: ["framework"] }, "/extKindPrefixes/0"],
    ["an extKind id of one segment", { extKinds: [thing("framework")] }, "/extKinds/0/id"],
    [
      "a base kind that is no Symbol kind",
      { extKinds: [thing("framework:demo:x", "widget")] },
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

  it("is accepted from a hint, whose derivedBy is any text the config gives it", () => {
    const registry = new VocabRegistry()
    registry.registerHint(
      frameworkManifest({ name: "hint-acme", provides: { derivedByPrefixes: ["Acme Thing"] } }),
    )
    expect(registry.findDerivedByOwner("Acme Thing")?.name).toBe("hint-acme")
  })
})
