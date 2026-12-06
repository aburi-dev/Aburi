import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import type { PluginContext } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { effectsTypeormManifest, TypeormEffectsPlugin, typeormEffectsPlugin } from "../src/index"

const testPluginContext: PluginContext = {
  registry: noopRegistry,
  config: {},
  workspaceRoot: "/tmp",
  log: silentLogger,
}

describe("TypeormEffectsPlugin", () => {
  it("exposes the effects-typeorm manifest", () => {
    expect(typeormEffectsPlugin.manifest).toBe(effectsTypeormManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(typeormEffectsPlugin.init(testPluginContext)).resolves.toBeUndefined()
  })

  it("dispatches classify() to the pure classifier, from the class and the singleton alike", () => {
    const call = makeCall({ target: "this.users.find", receiverType: "Repository" })
    const ctx = makeCtx({ imports: [importEdge({ source: "typeorm", symbols: ["Repository"] })] })
    const result = typeormEffectsPlugin.classify(call, ctx)
    expect(result).toMatchObject({ effectId: "db.read" })
    expect(new TypeormEffectsPlugin().classify(call, ctx)).toEqual(result)
  })
})
