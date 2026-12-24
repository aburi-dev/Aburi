import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsFetchManifest } from "../src/index"

describe("effectsFetchManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsFetchManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-fetch",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:fetch"],
        frameworks: [],
      },
    })
  })
})
