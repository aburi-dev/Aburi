import { isLibraryCall } from "@aburi/plugin-registry/library-calls"
import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { EFFECTS_PINO_PLUGIN_NAME } from "./constants"
import { PINO_LIBRARY } from "./library"
import { effectsPinoManifest } from "./manifest"

class PinoEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsPinoManifest = effectsPinoManifest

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
    const origin = { plugin: EFFECTS_PINO_PLUGIN_NAME, filePath: ctx.file.path }
    return isLibraryCall(call, ctx.file.imports, origin, PINO_LIBRARY)
  }
}

export const pinoEffectsPlugin: PinoEffectsPlugin = new PinoEffectsPlugin()

export { PinoEffectsPlugin }
