import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import type { PluginContext } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { AxiosEffectsPlugin, axiosEffectsPlugin, effectsAxiosManifest } from "../src/index"

const testPluginContext: PluginContext = {
  registry: noopRegistry,
  config: {},
  workspaceRoot: "/tmp",
  log: silentLogger,
}

describe("AxiosEffectsPlugin", () => {
  it("exposes the effects-axios manifest", () => {
    expect(axiosEffectsPlugin.manifest).toBe(effectsAxiosManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(axiosEffectsPlugin.init(testPluginContext)).resolves.toBeUndefined()
  })

  it("dispatches classify() to the pure classifier, from the class and the singleton alike", () => {
    const call = makeCall({ target: "axios.get", argumentCount: 1, literalArgs: ["/a"] })
    const ctx = makeCtx({
      imports: [importEdge({ source: "axios", symbols: ["default as axios"] })],
    })
    const result = axiosEffectsPlugin.classify(call, ctx)
    expect(result).toMatchObject({ effectId: "network.http" })
    expect(new AxiosEffectsPlugin().classify(call, ctx)).toEqual(result)
  })
})
