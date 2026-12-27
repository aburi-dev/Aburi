import type {
  FrameworkClassifyContext,
  FrameworkPlugin,
  OpaqueAstNode,
  PluginContext,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { classifyAxumSymbol } from "./classify"
import { frameworkAxumManifest } from "./manifest"

class AxumFrameworkPlugin implements FrameworkPlugin<OpaqueAstNode> {
  readonly manifest: typeof frameworkAxumManifest = frameworkAxumManifest

  async init(_ctx: PluginContext): Promise<void> {}

  classifySymbol(
    symbol: SymbolCandidate<OpaqueAstNode>,
    ctx: FrameworkClassifyContext,
  ): SymbolClassification | null {
    return classifyAxumSymbol(symbol, ctx)
  }
}

/** Singleton so `manifest` identity is stable for consumers comparing against the constant. */
export const axumFrameworkPlugin: AxumFrameworkPlugin = new AxumFrameworkPlugin()
export { AxumFrameworkPlugin }
