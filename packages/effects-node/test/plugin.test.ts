import { makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { effectsNodeManifest, NodeEffectsPlugin, nodeEffectsPlugin } from "../src/index"

describe("NodeEffectsPlugin", () => {
  it("exposes the effects-node manifest", () => {
    expect(nodeEffectsPlugin.manifest).toBe(effectsNodeManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      nodeEffectsPlugin.init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("answers calls and accesses alike from the class and the singleton", () => {
    const call = makeCall({ target: "Math.random", unboundHead: true })
    const access = {
      target: "process.env.PORT",
      line: 1,
      access: "read",
      unboundHead: true,
    } as const
    const plugin = new NodeEffectsPlugin()

    expect(nodeEffectsPlugin.classify(call, makeCtx())).toMatchObject({ effectId: "random" })
    expect(plugin.classify(call, makeCtx())).toEqual(nodeEffectsPlugin.classify(call, makeCtx()))
    expect(nodeEffectsPlugin.classifyAccess(access, makeCtx())).toMatchObject({
      effectId: "env.read",
    })
    expect(plugin.classifyAccess(access, makeCtx())).toEqual(
      nodeEffectsPlugin.classifyAccess(access, makeCtx()),
    )
  })
})
