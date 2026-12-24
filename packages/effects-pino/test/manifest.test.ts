import { VocabRegistry } from "@aburi/plugin-registry"
import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsPinoManifest } from "../src/index"

describe("effectsPinoManifest", () => {
  it("declares the plugin identity and no vocabulary, since it only drops calls", () => {
    expect(effectsPinoManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-pino",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: [],
        frameworks: [],
      },
    })
  })

  it("registers", () => {
    const registry = new VocabRegistry()
    registry.register(effectsPinoManifest)
    expect(registry.listPlugins().map((plugin) => plugin.name)).toEqual(["effects-pino"])
  })
})
