import { importEdge, makeCall, makeCtx, noopRegistry, silentLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { AwsEffectsPlugin, awsEffectsPlugin, effectsAwsManifest } from "../src/index"

describe("AwsEffectsPlugin", () => {
  it("exposes the effects-aws manifest", () => {
    expect(awsEffectsPlugin.manifest).toBe(effectsAwsManifest)
  })

  it("init resolves without touching plugin state", async () => {
    await expect(
      awsEffectsPlugin.init({
        registry: noopRegistry,
        config: {},
        workspaceRoot: "/tmp",
        log: silentLogger,
      }),
    ).resolves.toBeUndefined()
  })

  it("answers alike from the class and the singleton", () => {
    const call = makeCall({ target: "client.listBuckets", receiverType: "S3" })
    const ctx = makeCtx({
      imports: [importEdge({ source: "@aws-sdk/client-s3", symbols: ["S3"] })],
    })
    expect(awsEffectsPlugin.classify(call, ctx)).toEqual({
      effectId: "storage.read",
      confidence: "high",
      derivedBy: "effects-plugin:aws:s3.ListBuckets:*",
      clauses: ["ListBuckets"],
    })
    expect(new AwsEffectsPlugin().classify(call, ctx)).toEqual(awsEffectsPlugin.classify(call, ctx))
  })
})
