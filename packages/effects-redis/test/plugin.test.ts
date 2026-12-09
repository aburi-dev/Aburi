import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import type { PluginContext } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsRedisManifest, RedisEffectsPlugin, redisEffectsPlugin } from "../src/index"

const testPluginContext: PluginContext = {
  registry: noopRegistry,
  config: {},
  workspaceRoot: "/tmp",
  log: silentLogger,
}

describe("RedisEffectsPlugin", () => {
  it("exposes the effects-redis manifest and asks for imported values", () => {
    expect(redisEffectsPlugin.manifest).toBe(effectsRedisManifest)
    expect(redisEffectsPlugin.readsImportedValues).toBe(true)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(redisEffectsPlugin.init(testPluginContext)).resolves.toBeUndefined()
  })

  it("dispatches classify() to the pure classifier, from the class and the singleton alike", () => {
    const call = makeCall({ target: "this.redis.get", receiverType: "Redis", argumentCount: 1 })
    const ctx = makeCtx({ imports: [importEdge({ source: "ioredis", symbols: ["Redis"] })] })
    const result = redisEffectsPlugin.classify(call, ctx)
    expect(result).toMatchObject({ effectId: "x-redis:read" })
    expect(new RedisEffectsPlugin().classify(call, ctx)).toEqual(result)
  })
})
