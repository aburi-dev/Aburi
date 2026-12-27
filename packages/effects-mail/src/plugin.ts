import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyMailCall } from "./classify"
import { effectsMailManifest } from "./manifest"

class MailEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsMailManifest = effectsMailManifest

  // A transport is made in one module, `export const mailer = createTransport(options)`, and sends from
  // others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifyMailCall(call, ctx)
  }
}

export const mailEffectsPlugin: MailEffectsPlugin = new MailEffectsPlugin()

export { MailEffectsPlugin }
