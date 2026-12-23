import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsTypeormManifest } from "../src/index"

describe("effectsTypeormManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsTypeormManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-typeorm",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:typeorm"],
        frameworks: [],
      },
    })
  })
})
