import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import {
  effectsMessagingManifest,
  MessagingEffectsPlugin,
  messagingEffectsPlugin,
} from "../src/index"

describe("MessagingEffectsPlugin", () => {
  it("exposes the effects-messaging manifest", () => {
    expect(messagingEffectsPlugin.manifest).toBe(effectsMessagingManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      messagingEffectsPlugin.init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({ target: "events.sendBatch", receiverType: "Producer" })
    const ctx = makeCtx({ imports: [importEdge({ source: "kafkajs", symbols: ["Producer"] })] })
    expect(messagingEffectsPlugin.classify(call, ctx)).toEqual({
      effectId: "queue.publish",
      confidence: "high",
      derivedBy: "effects-plugin:messaging:publish:*",
    })
    expect(new MessagingEffectsPlugin().classify(call, ctx)).toEqual(
      messagingEffectsPlugin.classify(call, ctx),
    )
  })
})
