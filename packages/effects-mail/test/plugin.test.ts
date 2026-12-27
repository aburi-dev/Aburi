import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { effectsMailManifest, MailEffectsPlugin, mailEffectsPlugin } from "../src/index"

describe("MailEffectsPlugin", () => {
  it("exposes the effects-mail manifest", () => {
    expect(mailEffectsPlugin.manifest).toBe(effectsMailManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      mailEffectsPlugin.init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({ target: "client.sendMail", receiverType: "Transporter" })
    const ctx = makeCtx({
      imports: [importEdge({ source: "nodemailer", symbols: ["Transporter"] })],
    })
    expect(mailEffectsPlugin.classify(call, ctx)).toEqual({
      effectId: "email.send",
      confidence: "high",
      derivedBy: "effects-plugin:mail:nodemailer.transporter.sendMail",
    })
    expect(new MailEffectsPlugin().classify(call, ctx)).toEqual(
      mailEffectsPlugin.classify(call, ctx),
    )
  })
})
