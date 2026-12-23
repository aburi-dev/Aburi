import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsKyselyManifest } from "../src/index"

describe("effectsKyselyManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsKyselyManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-kysely",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:kysely"],
        frameworks: [],
      },
    })
  })
})
