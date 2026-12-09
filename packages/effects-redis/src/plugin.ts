import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  PluginContext,
} from "@aburi/types"
import { classifyRedisCall } from "./classify"
import { effectsRedisManifest } from "./manifest"

class RedisEffectsPlugin implements EffectPlugin {
  readonly manifest: typeof effectsRedisManifest = effectsRedisManifest

  // A client is made in one module and called from others.
  readonly readsImportedValues = true

  async init(_ctx: PluginContext): Promise<void> {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    return classifyRedisCall(call, ctx)
  }
}

export const redisEffectsPlugin: RedisEffectsPlugin = new RedisEffectsPlugin()

export { RedisEffectsPlugin }
