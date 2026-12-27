import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsAwsManifest } from "../src/index"

describe("effectsAwsManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsAwsManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-aws",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:aws"],
        frameworks: [],
      },
    })
  })
})
