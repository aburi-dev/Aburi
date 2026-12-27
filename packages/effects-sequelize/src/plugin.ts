import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifySequelizeCall } from "./classify"
import { effectsSequelizeManifest } from "./manifest"

class SequelizeEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsSequelizeManifest = effectsSequelizeManifest

  // A model is defined in one module, `export const User = sequelize.define("User", …)`, and
  // queried from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifySequelizeCall(call, ctx)
  }
}

export const sequelizeEffectsPlugin: SequelizeEffectsPlugin = new SequelizeEffectsPlugin()

export { SequelizeEffectsPlugin }
