import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsSqlManifest } from "../src/index"

describe("effectsSqlManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsSqlManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-sql",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:sql"],
        frameworks: [],
      },
    })
  })
})
