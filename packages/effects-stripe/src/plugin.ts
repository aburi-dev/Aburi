import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyStripeCall } from "./classify"
import { effectsStripeManifest } from "./manifest"

class StripeEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsStripeManifest = effectsStripeManifest

  // A client is made in one module, `export const stripe = new Stripe(key)`, and called from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifyStripeCall(call, ctx)
  }
}

export const stripeEffectsPlugin: StripeEffectsPlugin = new StripeEffectsPlugin()

export { StripeEffectsPlugin }
