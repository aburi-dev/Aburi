import {
  makeCandidate,
  makeFrameworkCtx,
  noopRegistry,
  relativePath,
  silentLogger,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import {
  classifyNitroSymbol,
  frameworkNitroManifest,
  NitroFrameworkPlugin,
  nitroFrameworkPlugin,
} from "../src/index"

describe("NitroFrameworkPlugin", () => {
  it("exposes the manifest constant, from the class and the singleton alike", () => {
    expect(nitroFrameworkPlugin.manifest).toBe(frameworkNitroManifest)
    expect(new NitroFrameworkPlugin().manifest).toBe(frameworkNitroManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      new NitroFrameworkPlugin().init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("dispatches classifySymbol to classifyNitroSymbol, from the class and the singleton alike", () => {
    const path = "server/api/health.get.ts"
    const candidate = makeCandidate({
      kind: "function",
      name: "health",
      derivedBy: ["export-default"],
      source: { file: path, startLine: 1, endLine: 1, startColumn: null, endColumn: null },
    })
    const ctx = makeFrameworkCtx({
      path,
      nearestPackage: { root: relativePath("."), frameworks: ["nuxt"] },
    })
    const expected = classifyNitroSymbol(candidate, ctx)

    expect(expected?.extKind).toBe("framework:nitro:route")
    expect(nitroFrameworkPlugin.classifySymbol(candidate, ctx)).toEqual(expected)
    expect(new NitroFrameworkPlugin().classifySymbol(candidate, ctx)).toEqual(expected)
  })
})
