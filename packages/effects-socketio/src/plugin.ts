import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifySocketioCall } from "./classify"
import { effectsSocketioManifest } from "./manifest"

class SocketioEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsSocketioManifest = effectsSocketioManifest

  // A server is made in one module, `export const io = new Server(http)`, and emits from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifySocketioCall(call, ctx)
  }
}

export const socketioEffectsPlugin: SocketioEffectsPlugin = new SocketioEffectsPlugin()

export { SocketioEffectsPlugin }
