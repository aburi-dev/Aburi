import type {
  AccessCandidate,
  AccessClassification,
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyNodeAccess } from "./access"
import { classifyNodeCall } from "./classify"
import { effectsNodeManifest } from "./manifest"

class NodeEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsNodeManifest = effectsNodeManifest

  // `export const execAsync = promisify(exec)` is made in one module and called from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifyNodeCall(call, ctx)
  }

  classifyAccess(access: AccessCandidate, ctx: ClassifyContext): AccessClassification | null {
    return classifyNodeAccess(access, ctx)
  }
}

export const nodeEffectsPlugin: NodeEffectsPlugin = new NodeEffectsPlugin()

export { NodeEffectsPlugin }
