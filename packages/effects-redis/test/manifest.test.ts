import { VocabRegistry } from "@aburi/plugin-registry"
import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsRedisManifest } from "../src/index"

describe("effectsRedisManifest", () => {
  it("declares the plugin identity and the two Redis effects it owns", () => {
    expect(effectsRedisManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-redis",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [
          { id: "x-redis:read", description: "Redis keyspace read" },
          { id: "x-redis:write", description: "Redis keyspace write" },
        ],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:redis"],
        frameworks: [],
      },
    })
  })

  it("registers its effects under the prefix its name gives", () => {
    const registry = new VocabRegistry()
    registry.register(effectsRedisManifest)
    expect(
      ["x-redis:read", "x-redis:write"].map((id) => registry.findEffect(id)?.owner.name),
    ).toEqual(["effects-redis", "effects-redis"])
  })
})
