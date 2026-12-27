import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyMongodbCall } from "./classify"
import { effectsMongodbManifest } from "./manifest"

class MongodbEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsMongodbManifest = effectsMongodbManifest

  // A collection is opened in one module, `export const users = db.collection("users")`, and
  // queried from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifyMongodbCall(call, ctx)
  }
}

export const mongodbEffectsPlugin: MongodbEffectsPlugin = new MongodbEffectsPlugin()

export { MongodbEffectsPlugin }
