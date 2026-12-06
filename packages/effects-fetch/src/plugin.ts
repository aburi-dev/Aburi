import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyFetchCall } from "./classify"
import { effectsFetchManifest } from "./manifest"

class FetchEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsFetchManifest = effectsFetchManifest

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | null {
    return classifyFetchCall(call, ctx)
  }
}

export const fetchEffectsPlugin: FetchEffectsPlugin = new FetchEffectsPlugin()

export { FetchEffectsPlugin }
