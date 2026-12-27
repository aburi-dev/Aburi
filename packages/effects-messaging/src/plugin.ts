import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyMessagingCall } from "./classify"
import { effectsMessagingManifest } from "./manifest"

class MessagingEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsMessagingManifest = effectsMessagingManifest

  // A producer is made in one module, `export const producer = kafka.producer()`, and sends from
  // others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | null {
    return classifyMessagingCall(call, ctx)
  }
}

export const messagingEffectsPlugin: MessagingEffectsPlugin = new MessagingEffectsPlugin()

export { MessagingEffectsPlugin }
