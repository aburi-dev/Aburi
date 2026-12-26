import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { effectsMongodbManifest, MongodbEffectsPlugin, mongodbEffectsPlugin } from "../src/index"

describe("MongodbEffectsPlugin", () => {
  it("exposes the effects-mongodb manifest", () => {
    expect(mongodbEffectsPlugin.manifest).toBe(effectsMongodbManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      mongodbEffectsPlugin.init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({ target: "users.insertOne", receiverType: "Collection" })
    const ctx = makeCtx({ imports: [importEdge({ source: "mongodb", symbols: ["Collection"] })] })
    expect(mongodbEffectsPlugin.classify(call, ctx)).toEqual({
      effectId: "db.write",
      confidence: "high",
      derivedBy: "effects-plugin:mongodb:write:*",
    })
    expect(new MongodbEffectsPlugin().classify(call, ctx)).toEqual(
      mongodbEffectsPlugin.classify(call, ctx),
    )
  })
})
