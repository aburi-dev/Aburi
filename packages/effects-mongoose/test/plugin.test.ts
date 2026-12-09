import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import type { PluginContext } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsMongooseManifest, MongooseEffectsPlugin, mongooseEffectsPlugin } from "../src/index"

const testPluginContext: PluginContext = {
  registry: noopRegistry,
  config: {},
  workspaceRoot: "/tmp",
  log: silentLogger,
}

describe("MongooseEffectsPlugin", () => {
  it("exposes the effects-mongoose manifest and reads what imported names hold", () => {
    expect(mongooseEffectsPlugin.manifest).toBe(effectsMongooseManifest)
    expect(mongooseEffectsPlugin.readsImportedValues).toBe(true)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(mongooseEffectsPlugin.init(testPluginContext)).resolves.toBeUndefined()
  })

  it("dispatches classify() to the pure classifier, from the class and the singleton alike", () => {
    const call = makeCall({ target: "this.catModel.find", receiverType: "Model" })
    const ctx = makeCtx({ imports: [importEdge({ source: "mongoose", symbols: ["Model"] })] })
    const result = mongooseEffectsPlugin.classify(call, ctx)
    expect(result).toMatchObject({ effectId: "db.read" })
    expect(new MongooseEffectsPlugin().classify(call, ctx)).toEqual(result)
  })
})
