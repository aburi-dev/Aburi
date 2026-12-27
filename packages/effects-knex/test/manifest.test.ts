import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsKnexManifest } from "../src/index"

describe("effectsKnexManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsKnexManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-knex",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:knex"],
        frameworks: [],
      },
    })
  })
})
