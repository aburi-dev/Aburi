import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyKyselyCall } from "./classify"
import { effectsKyselyManifest } from "./manifest"

class KyselyEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsKyselyManifest = effectsKyselyManifest

  // A `Kysely` instance is made in one module and queried from others under any name.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifyKyselyCall(call, ctx)
  }
}

export const kyselyEffectsPlugin: KyselyEffectsPlugin = new KyselyEffectsPlugin()

export { KyselyEffectsPlugin }
