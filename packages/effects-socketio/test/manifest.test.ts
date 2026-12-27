import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsSocketioManifest } from "../src/index"

describe("effectsSocketioManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsSocketioManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-socketio",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:socketio"],
        frameworks: [],
      },
    })
  })
})
