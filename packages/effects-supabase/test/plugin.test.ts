import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { effectsSupabaseManifest, SupabaseEffectsPlugin, supabaseEffectsPlugin } from "../src/index"

describe("SupabaseEffectsPlugin", () => {
  it("exposes the effects-supabase manifest", () => {
    expect(supabaseEffectsPlugin.manifest).toBe(effectsSupabaseManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      supabaseEffectsPlugin.init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({ target: "client.auth.getUser", receiverRootType: "SupabaseClient" })
    const ctx = makeCtx({
      imports: [importEdge({ source: "@supabase/supabase-js", symbols: ["SupabaseClient"] })],
    })
    expect(supabaseEffectsPlugin.classify(call, ctx)).toEqual({
      effectId: "network.http",
      confidence: "high",
      derivedBy: "effects-plugin:supabase:auth.getUser",
    })
    expect(new SupabaseEffectsPlugin().classify(call, ctx)).toEqual(
      supabaseEffectsPlugin.classify(call, ctx),
    )
  })
})
