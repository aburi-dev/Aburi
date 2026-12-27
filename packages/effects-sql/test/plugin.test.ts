import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { effectsSqlManifest, SqlEffectsPlugin, sqlEffectsPlugin } from "../src/index"

describe("SqlEffectsPlugin", () => {
  it("exposes the effects-sql manifest", () => {
    expect(sqlEffectsPlugin.manifest).toBe(effectsSqlManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      sqlEffectsPlugin.init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({
      target: "pool.query",
      receiverType: "Pool",
      argumentCount: 1,
      literalArgs: ["delete from users"],
    })
    const ctx = makeCtx({ imports: [importEdge({ source: "pg", symbols: ["Pool"] })] })
    expect(sqlEffectsPlugin.classify(call, ctx)).toEqual({
      effectId: "db.write",
      confidence: "high",
      derivedBy: "effects-plugin:sql:write",
      clauses: ["delete"],
    })
    expect(new SqlEffectsPlugin().classify(call, ctx)).toEqual(sqlEffectsPlugin.classify(call, ctx))
  })
})
