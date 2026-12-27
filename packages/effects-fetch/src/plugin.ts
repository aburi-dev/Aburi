import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyFetchCall } from "./classify"
import { effectsFetchManifest } from "./manifest"
import { readRequestFunctions } from "./options"

class FetchEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsFetchManifest = effectsFetchManifest

  // A client is made in one module and called from another.
  readonly readsImportedValues = true

  // The config may name a method of the workspace's own as one that sends a request.
  readonly readsWorkspaceMethods = true

  async init(ctx: PluginContext): Promise<void> {
    readRequestFunctions(ctx.config)
  }

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | null {
    return classifyFetchCall(call, ctx)
  }
}

export const fetchEffectsPlugin: FetchEffectsPlugin = new FetchEffectsPlugin()

export { FetchEffectsPlugin }
