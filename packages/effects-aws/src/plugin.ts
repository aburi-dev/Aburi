import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyAwsCall } from "./classify"
import { effectsAwsManifest } from "./manifest"

class AwsEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsAwsManifest = effectsAwsManifest

  // A client is made in one module, `export const s3 = new S3Client({})`, and called from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifyAwsCall(call, ctx)
  }
}

export const awsEffectsPlugin: AwsEffectsPlugin = new AwsEffectsPlugin()

export { AwsEffectsPlugin }
