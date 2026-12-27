import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsSupabaseManifest } from "../src/index"

describe("effectsSupabaseManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsSupabaseManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-supabase",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:supabase"],
        frameworks: [],
      },
    })
  })
})
