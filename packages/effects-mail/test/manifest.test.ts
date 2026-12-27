import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsMailManifest } from "../src/index"

describe("effectsMailManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsMailManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-mail",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:mail"],
        frameworks: [],
      },
    })
  })
})
