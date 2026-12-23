import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsMongooseManifest } from "../src/index"

describe("effectsMongooseManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsMongooseManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-mongoose",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:mongoose"],
        frameworks: [],
      },
    })
  })
})
