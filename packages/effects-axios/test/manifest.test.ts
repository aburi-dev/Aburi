import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsAxiosManifest } from "../src/index"

describe("effectsAxiosManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsAxiosManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-axios",
      version: "0.0.0",
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:axios"],
        frameworks: [],
      },
    })
  })
})
