import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifySqlCall } from "./classify"
import { effectsSqlManifest } from "./manifest"

class SqlEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsSqlManifest = effectsSqlManifest

  // A pool is made in one module, `export const pool = new Pool()`, and queried from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifySqlCall(call, ctx)
  }
}

export const sqlEffectsPlugin: SqlEffectsPlugin = new SqlEffectsPlugin()

export { SqlEffectsPlugin }
