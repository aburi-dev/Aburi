import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsBullmqManifest } from "../src/index"

describe("effectsBullmqManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsBullmqManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-bullmq",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:bullmq"],
        frameworks: [],
      },
    })
  })
})
