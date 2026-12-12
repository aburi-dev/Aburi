import type {
  FrameworkClassifyContext,
  FrameworkPlugin,
  OpaqueAstNode,
  PluginContext,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { classifyFastifySymbol } from "./classify"
import { frameworkFastifyManifest } from "./manifest"

class FastifyFrameworkPlugin implements FrameworkPlugin<OpaqueAstNode> {
  readonly manifest: typeof frameworkFastifyManifest = frameworkFastifyManifest

  async init(_ctx: PluginContext): Promise<void> {}

  classifySymbol(
    symbol: SymbolCandidate<OpaqueAstNode>,
    ctx: FrameworkClassifyContext,
  ): SymbolClassification | null {
    return classifyFastifySymbol(symbol, ctx)
  }
}

/** Singleton so `manifest` identity is stable for consumers comparing against the constant. */
export const fastifyFrameworkPlugin: FastifyFrameworkPlugin = new FastifyFrameworkPlugin()
export { FastifyFrameworkPlugin }
