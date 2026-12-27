import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { effectsStripeManifest, StripeEffectsPlugin, stripeEffectsPlugin } from "../src/index"

describe("StripeEffectsPlugin", () => {
  it("exposes the effects-stripe manifest", () => {
    expect(stripeEffectsPlugin.manifest).toBe(effectsStripeManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      stripeEffectsPlugin.init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({ target: "client.balance.retrieve", receiverRootType: "Stripe" })
    const ctx = makeCtx({ imports: [importEdge({ source: "stripe", symbols: ["Stripe"] })] })
    expect(stripeEffectsPlugin.classify(call, ctx)).toEqual({
      effectId: "network.http",
      confidence: "high",
      derivedBy: "effects-plugin:stripe:balance.retrieve",
    })
    expect(new StripeEffectsPlugin().classify(call, ctx)).toEqual(
      stripeEffectsPlugin.classify(call, ctx),
    )
  })
})
