import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyKnexCall } from "./classify"
import { effectsKnexManifest } from "./manifest"

class KnexEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsKnexManifest = effectsKnexManifest

  // An instance is made in one module, `export const db = knex(config)`, and queried from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifyKnexCall(call, ctx)
  }
}

export const knexEffectsPlugin: KnexEffectsPlugin = new KnexEffectsPlugin()

export { KnexEffectsPlugin }
