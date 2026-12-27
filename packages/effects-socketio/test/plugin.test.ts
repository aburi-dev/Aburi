import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { effectsSocketioManifest, SocketioEffectsPlugin, socketioEffectsPlugin } from "../src/index"

describe("SocketioEffectsPlugin", () => {
  it("exposes the effects-socketio manifest", () => {
    expect(socketioEffectsPlugin.manifest).toBe(effectsSocketioManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      socketioEffectsPlugin.init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({ target: "client.disconnect", receiverType: "Socket" })
    const ctx = makeCtx({ imports: [importEdge({ source: "socket.io", symbols: ["Socket"] })] })
    expect(socketioEffectsPlugin.classify(call, ctx)).toEqual({
      effectId: "network.ws",
      confidence: "high",
      derivedBy: "effects-plugin:socketio:disconnect",
    })
    expect(new SocketioEffectsPlugin().classify(call, ctx)).toEqual(
      socketioEffectsPlugin.classify(call, ctx),
    )
  })
})
