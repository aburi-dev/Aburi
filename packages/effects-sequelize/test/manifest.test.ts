import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsSequelizeManifest } from "../src/index"

describe("effectsSequelizeManifest", () => {
  it("declares the plugin identity and no vocabulary of its own", () => {
    expect(effectsSequelizeManifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-sequelize",
      version: expect.any(String),
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:sequelize"],
        frameworks: [],
      },
    })
  })
})
