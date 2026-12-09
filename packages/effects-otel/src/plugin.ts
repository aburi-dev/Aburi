import { isLibraryCall } from "@aburi/plugin-registry/library-calls"
import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { EFFECTS_OTEL_PLUGIN_NAME } from "./constants"
import { OTEL_LIBRARY } from "./library"
import { effectsOtelManifest } from "./manifest"

class OtelEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsOtelManifest = effectsOtelManifest

  // A tracer or a meter is made in one module and used from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(
    _call: CallCandidate,
    _ctx: ClassifyContext,
  ): EffectClassification | EffectDecline | null {
    return null
  }

  dropsCall(call: CallCandidate, ctx: ClassifyContext): boolean {
    const origin = { plugin: EFFECTS_OTEL_PLUGIN_NAME, filePath: ctx.file.path }
    return isLibraryCall(call, ctx.file.imports, origin, OTEL_LIBRARY)
  }
}

export const otelEffectsPlugin: OtelEffectsPlugin = new OtelEffectsPlugin()

export { OtelEffectsPlugin }
