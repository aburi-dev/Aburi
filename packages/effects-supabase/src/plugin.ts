import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifySupabaseCall } from "./classify"
import { effectsSupabaseManifest } from "./manifest"

class SupabaseEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsSupabaseManifest = effectsSupabaseManifest

  // A client is made in one module, `export const supabase = createClient(url, key)`, and called
  // from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifySupabaseCall(call, ctx)
  }
}

export const supabaseEffectsPlugin: SupabaseEffectsPlugin = new SupabaseEffectsPlugin()

export { SupabaseEffectsPlugin }
