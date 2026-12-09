import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import type { PluginContext } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { BullmqEffectsPlugin, bullmqEffectsPlugin, effectsBullmqManifest } from "../src/index"

const testPluginContext: PluginContext = {
  registry: noopRegistry,
  config: {},
  workspaceRoot: "/tmp",
  log: silentLogger,
}

describe("BullmqEffectsPlugin", () => {
  it("exposes the effects-bullmq manifest and asks for imported values", () => {
    expect(bullmqEffectsPlugin.manifest).toBe(effectsBullmqManifest)
    expect(bullmqEffectsPlugin.readsImportedValues).toBe(true)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(bullmqEffectsPlugin.init(testPluginContext)).resolves.toBeUndefined()
  })

  it("dispatches classify() to the pure classifier, from the class and the singleton alike", () => {
    const call = makeCall({ target: "this.emails.add", receiverType: "Queue", argumentCount: 2 })
    const ctx = makeCtx({ imports: [importEdge({ source: "bullmq", symbols: ["Queue"] })] })
    const result = bullmqEffectsPlugin.classify(call, ctx)
    expect(result).toMatchObject({ effectId: "queue.publish" })
    expect(new BullmqEffectsPlugin().classify(call, ctx)).toEqual(result)
  })
})
