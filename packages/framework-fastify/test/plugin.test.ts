import { noopRegistry, silentLogger } from "@aburi/test-support"
import type { PluginContext } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { fastifyFrameworkPlugin, frameworkFastifyManifest } from "../src/index"

const pluginContext: PluginContext = {
  registry: noopRegistry,
  config: {},
  workspaceRoot: "/tmp",
  log: silentLogger,
}

describe("fastifyFrameworkPlugin", () => {
  it("exposes the framework-fastify manifest identity", () => {
    expect(fastifyFrameworkPlugin.manifest).toBe(frameworkFastifyManifest)
  })

  it("init() resolves and is idempotent across multiple calls", async () => {
    await expect(fastifyFrameworkPlugin.init(pluginContext)).resolves.toBeUndefined()
    await expect(fastifyFrameworkPlugin.init(pluginContext)).resolves.toBeUndefined()
  })
})
