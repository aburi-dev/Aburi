import { describe, expect, it } from "vitest"
import { frameworkNitroManifest } from "../src/index"

describe("frameworkNitroManifest", () => {
  it("declares the nitro and nuxt frameworks, owning the framework:nitro prefixes and no effects", () => {
    expect(frameworkNitroManifest).toMatchObject({
      name: "framework-nitro",
      type: "framework",
      provides: {
        effects: [],
        effectPrefixes: [],
        extKindPrefixes: ["framework:nitro"],
        derivedByPrefixes: ["framework:nitro"],
        frameworks: ["nitro", "nuxt"],
      },
    })
  })

  it("declares each role as a function to a consumer without the plugin", () => {
    expect(
      Object.fromEntries(frameworkNitroManifest.provides.extKinds.map((e) => [e.id, e.baseKind])),
    ).toEqual({
      "framework:nitro:route": "function",
      "framework:nitro:middleware": "function",
    })
  })
})
