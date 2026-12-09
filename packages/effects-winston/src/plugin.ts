import { isLibraryCall } from "@aburi/plugin-registry/library-calls"
import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { EFFECTS_WINSTON_PLUGIN_NAME } from "./constants"
import { WINSTON_LIBRARY } from "./library"
import { effectsWinstonManifest } from "./manifest"

class WinstonEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsWinstonManifest = effectsWinstonManifest

  // A logger is made in one module and used from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(
    _call: CallCandidate,
    _ctx: ClassifyContext,
  ): EffectClassification | EffectDecline | null {
    return null
  }

  dropsCall(call: CallCandidate, ctx: ClassifyContext): boolean {
    const origin = { plugin: EFFECTS_WINSTON_PLUGIN_NAME, filePath: ctx.file.path }
    return isLibraryCall(call, ctx.file.imports, origin, WINSTON_LIBRARY)
  }
}

export const winstonEffectsPlugin: WinstonEffectsPlugin = new WinstonEffectsPlugin()

export { WinstonEffectsPlugin }
