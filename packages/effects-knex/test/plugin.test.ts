import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { effectsKnexManifest, KnexEffectsPlugin, knexEffectsPlugin } from "../src/index"

describe("KnexEffectsPlugin", () => {
  it("exposes the effects-knex manifest", () => {
    expect(knexEffectsPlugin.manifest).toBe(effectsKnexManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      knexEffectsPlugin.init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({ target: "store.insert", receiverType: "Knex", argumentCount: 1 })
    const ctx = makeCtx({ imports: [importEdge({ source: "knex", symbols: ["Knex"] })] })
    expect(knexEffectsPlugin.classify(call, ctx)).toEqual({
      effectId: "db.write",
      confidence: "high",
      derivedBy: "effects-plugin:knex:write:*",
      clauses: ["insert.*"],
    })
    expect(new KnexEffectsPlugin().classify(call, ctx)).toEqual(
      knexEffectsPlugin.classify(call, ctx),
    )
  })
})
