import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsMessagingManifest } from "../src/index"

describe("effectsMessagingManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsMessagingManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-messaging",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:messaging"],
        frameworks: [],
      },
    })
  })
})
