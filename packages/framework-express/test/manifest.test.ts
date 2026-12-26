import { describe, expect, it } from "vitest"
import { EXPRESS_EXT_KINDS, frameworkExpressManifest } from "../src/index"

describe("frameworkExpressManifest", () => {
  it("declares every Express extKind", () => {
    const ids = frameworkExpressManifest.provides.extKinds.map((e) => e.id)
    expect(new Set(ids)).toEqual(new Set(EXPRESS_EXT_KINDS))
  })

  it.each([
    ["router", "const"],
    ["route", "call"],
    ["middleware", "call"],
    ["error-middleware", "call"],
    ["mount", "call"],
    ["registrar", "function"],
  ])("bases framework:express:%s on a %s", (role, baseKind) => {
    const { extKinds } = frameworkExpressManifest.provides
    expect(extKinds.find(({ id }) => id === `framework:express:${role}`)?.baseKind).toBe(baseKind)
  })

  it("owns the framework:express prefix in both extKindPrefixes and derivedByPrefixes", () => {
    expect(frameworkExpressManifest.provides.extKindPrefixes).toContain("framework:express")
    expect(frameworkExpressManifest.provides.derivedByPrefixes).toContain("framework:express")
  })

  it("is a framework manifest registering express and declaring no effects", () => {
    expect(frameworkExpressManifest.type).toBe("framework")
    expect(frameworkExpressManifest.provides.frameworks).toEqual(["express"])
    expect(frameworkExpressManifest.provides.effects).toHaveLength(0)
    expect(frameworkExpressManifest.provides.effectPrefixes).toHaveLength(0)
  })
})
