import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyAxiosCall } from "./classify"
import { effectsAxiosManifest } from "./manifest"

class AxiosEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsAxiosManifest = effectsAxiosManifest

  // An instance is made in one module and called from another.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | null {
    return classifyAxiosCall(call, ctx)
  }
}

export const axiosEffectsPlugin: AxiosEffectsPlugin = new AxiosEffectsPlugin()

export { AxiosEffectsPlugin }
