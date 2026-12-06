import { makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import type { PluginContext } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsFetchManifest, FetchEffectsPlugin, fetchEffectsPlugin } from "../src/index"

const testPluginContext: PluginContext = {
  registry: noopRegistry,
  config: {},
  workspaceRoot: "/tmp",
  log: silentLogger,
}

describe("FetchEffectsPlugin", () => {
  it("exposes the effects-fetch manifest", () => {
    expect(fetchEffectsPlugin.manifest).toBe(effectsFetchManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(fetchEffectsPlugin.init(testPluginContext)).resolves.toBeUndefined()
  })

  it("dispatches classify() to the pure classifier, from the class and the singleton alike", () => {
    const call = makeCall({
      target: "fetch",
      unboundHead: true,
      argumentCount: 1,
      literalArgs: ["/a"],
    })
    const result = fetchEffectsPlugin.classify(call, makeCtx())
    expect(result).toMatchObject({ effectId: "network.http" })
    expect(new FetchEffectsPlugin().classify(call, makeCtx())).toEqual(result)
  })
})
