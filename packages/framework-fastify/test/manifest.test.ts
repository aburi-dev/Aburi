import { describe, expect, it } from "vitest"
import { FASTIFY_EXT_KINDS, frameworkFastifyManifest } from "../src/index"

describe("frameworkFastifyManifest", () => {
  it("declares every Fastify extKind", () => {
    const ids = frameworkFastifyManifest.provides.extKinds.map((e) => e.id)
    expect(new Set(ids)).toEqual(new Set(FASTIFY_EXT_KINDS))
  })

  it("owns the framework:fastify prefix in both extKindPrefixes and derivedByPrefixes", () => {
    expect(frameworkFastifyManifest.provides.extKindPrefixes).toEqual(["framework:fastify"])
    expect(frameworkFastifyManifest.provides.derivedByPrefixes).toEqual(["framework:fastify"])
  })

  it("is a framework manifest registering fastify and declaring no effects", () => {
    expect(frameworkFastifyManifest.type).toBe("framework")
    expect(frameworkFastifyManifest.provides.frameworks).toEqual(["fastify"])
    expect(frameworkFastifyManifest.provides.effects).toHaveLength(0)
    expect(frameworkFastifyManifest.provides.effectPrefixes).toHaveLength(0)
  })
})
