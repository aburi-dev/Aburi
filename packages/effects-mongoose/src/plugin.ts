import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyMongooseCall } from "./classify"
import { effectsMongooseManifest } from "./manifest"

class MongooseEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsMongooseManifest = effectsMongooseManifest

  // A model is made in one module and queried from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | null {
    return classifyMongooseCall(call, ctx)
  }
}

export const mongooseEffectsPlugin: MongooseEffectsPlugin = new MongooseEffectsPlugin()

export { MongooseEffectsPlugin }
