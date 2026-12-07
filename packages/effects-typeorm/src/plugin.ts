import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyTypeormCall } from "./classify"
import { effectsTypeormManifest } from "./manifest"

class TypeormEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsTypeormManifest = effectsTypeormManifest

  // A data source is made in one module and called from another.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifyTypeormCall(call, ctx)
  }
}

export const typeormEffectsPlugin: TypeormEffectsPlugin = new TypeormEffectsPlugin()

export { TypeormEffectsPlugin }
