import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import type { PluginContext } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsKyselyManifest, KyselyEffectsPlugin, kyselyEffectsPlugin } from "../src/index"

const testPluginContext: PluginContext = {
  registry: noopRegistry,
  config: {},
  workspaceRoot: "/tmp",
  log: silentLogger,
}

describe("KyselyEffectsPlugin", () => {
  it("exposes the effects-kysely manifest and reads the values imported names hold", () => {
    expect(kyselyEffectsPlugin.manifest).toBe(effectsKyselyManifest)
    expect(kyselyEffectsPlugin.readsImportedValues).toBe(true)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(kyselyEffectsPlugin.init(testPluginContext)).resolves.toBeUndefined()
  })

  it("dispatches classify() to the pure classifier, from the class and the singleton alike", () => {
    const ctx = makeCtx({ imports: [importEdge({ source: "kysely", symbols: ["Kysely"] })] })
    const call = makeCall({ target: "db.insertInto", argumentCount: 1, literalArgs: ["person"] })
    const result = kyselyEffectsPlugin.classify(call, ctx)
    expect(result).toEqual({
      effectId: "db.write",
      confidence: "high",
      derivedBy: "effects-plugin:kysely:write:person",
      clauses: [],
    })
    expect(new KyselyEffectsPlugin().classify(call, ctx)).toEqual(result)
  })
})
