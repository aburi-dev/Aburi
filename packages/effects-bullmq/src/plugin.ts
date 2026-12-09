import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyBullmqCall } from "./classify"
import { effectsBullmqManifest } from "./manifest"

class BullmqEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsBullmqManifest = effectsBullmqManifest

  // A queue is made in one module and filled from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | null {
    return classifyBullmqCall(call, ctx)
  }
}

export const bullmqEffectsPlugin: BullmqEffectsPlugin = new BullmqEffectsPlugin()

export { BullmqEffectsPlugin }
