import { makeCandidate, makeFrameworkCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import {
  classifySvelteKitSymbol,
  frameworkSvelteKitManifest,
  SvelteKitFrameworkPlugin,
  svelteKitFrameworkPlugin,
} from "../src/index"

describe("SvelteKitFrameworkPlugin", () => {
  it("exposes the manifest constant, from the class and the singleton alike", () => {
    expect(svelteKitFrameworkPlugin.manifest).toBe(frameworkSvelteKitManifest)
    expect(new SvelteKitFrameworkPlugin().manifest).toBe(frameworkSvelteKitManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      new SvelteKitFrameworkPlugin().init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("dispatches classifySymbol to classifySvelteKitSymbol, from the class and the singleton alike", () => {
    const path = "src/routes/api/+server.ts"
    const candidate = makeCandidate({
      kind: "function",
      name: "GET",
      derivedBy: ["export-keyword"],
      source: { file: path, startLine: 1, endLine: 1, startColumn: null, endColumn: null },
    })
    const ctx = makeFrameworkCtx({ path })
    const expected = classifySvelteKitSymbol(candidate, ctx)

    expect(expected?.extKind).toBe("framework:sveltekit:endpoint")
    expect(svelteKitFrameworkPlugin.classifySymbol(candidate, ctx)).toEqual(expected)
    expect(new SvelteKitFrameworkPlugin().classifySymbol(candidate, ctx)).toEqual(expected)
  })
})
