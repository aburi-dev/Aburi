import { noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import {
  frameworkReactRouterManifest,
  ReactRouterFrameworkPlugin,
  reactRouterFrameworkPlugin,
} from "../src/index"

describe("ReactRouterFrameworkPlugin", () => {
  it("exposes the frameworkReactRouterManifest constant, from the class and the singleton alike", () => {
    expect(reactRouterFrameworkPlugin.manifest).toBe(frameworkReactRouterManifest)
    expect(new ReactRouterFrameworkPlugin().manifest).toBe(frameworkReactRouterManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      new ReactRouterFrameworkPlugin().init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })
})
