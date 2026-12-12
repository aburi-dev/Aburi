import { describe, expect, it } from "vitest"
import { ENDPOINT_EXPORTS, frameworkSvelteKitManifest } from "../src/index"

describe("frameworkSvelteKitManifest", () => {
  it("declares the sveltekit framework, owning the framework:sveltekit prefixes and no effects", () => {
    expect(frameworkSvelteKitManifest).toMatchObject({
      name: "framework-sveltekit",
      type: "framework",
      provides: {
        effects: [],
        effectPrefixes: [],
        extKindPrefixes: ["framework:sveltekit"],
        derivedByPrefixes: ["framework:sveltekit"],
        frameworks: ["sveltekit"],
        exitCalls: [{ module: "@sveltejs/kit", exports: ["error", "redirect"] }],
      },
    })
  })

  it("declares each role with the kind a consumer without the plugin falls back to", () => {
    expect(
      Object.fromEntries(
        frameworkSvelteKitManifest.provides.extKinds.map((e) => [e.id, e.baseKind]),
      ),
    ).toEqual({
      "framework:sveltekit:endpoint": "function",
      "framework:sveltekit:page-load": "function",
      "framework:sveltekit:layout-load": "function",
      "framework:sveltekit:page-server-load": "function",
      "framework:sveltekit:layout-server-load": "function",
      "framework:sveltekit:actions": "const",
      "framework:sveltekit:action": "method",
      "framework:sveltekit:entries": "function",
      "framework:sveltekit:page-option": "const",
      "framework:sveltekit:handle": "function",
      "framework:sveltekit:handle-fetch": "function",
      "framework:sveltekit:handle-error": "function",
      "framework:sveltekit:init": "function",
      "framework:sveltekit:reroute": "function",
      "framework:sveltekit:transport": "const",
    })
  })

  it("lists the exports a +server module answers requests with", () => {
    expect([...ENDPOINT_EXPORTS]).toEqual([
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
      "HEAD",
      "QUERY",
      "fallback",
    ])
  })
})
