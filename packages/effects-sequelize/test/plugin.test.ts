import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import {
  effectsSequelizeManifest,
  SequelizeEffectsPlugin,
  sequelizeEffectsPlugin,
} from "../src/index"

describe("SequelizeEffectsPlugin", () => {
  it("exposes the effects-sequelize manifest", () => {
    expect(sequelizeEffectsPlugin.manifest).toBe(effectsSequelizeManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      sequelizeEffectsPlugin.init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({ target: "users.truncate", receiverType: "ModelStatic" })
    const ctx = makeCtx({
      imports: [importEdge({ source: "sequelize", symbols: ["ModelStatic"] })],
    })
    expect(sequelizeEffectsPlugin.classify(call, ctx)).toEqual({
      effectId: "db.write",
      confidence: "high",
      derivedBy: "effects-plugin:sequelize:write",
    })
    expect(new SequelizeEffectsPlugin().classify(call, ctx)).toEqual(
      sequelizeEffectsPlugin.classify(call, ctx),
    )
  })
})
