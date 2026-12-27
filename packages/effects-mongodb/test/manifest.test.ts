import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsMongodbManifest } from "../src/index"

describe("effectsMongodbManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsMongodbManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-mongodb",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:mongodb"],
        frameworks: [],
      },
    })
  })
})
