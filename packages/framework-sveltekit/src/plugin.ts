import type {
  FrameworkClassifyContext,
  FrameworkPlugin,
  OpaqueAstNode,
  PluginContext,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { classifySvelteKitSymbol } from "./classify"
import { frameworkSvelteKitManifest } from "./manifest"

class SvelteKitFrameworkPlugin implements FrameworkPlugin<OpaqueAstNode> {
  readonly manifest: typeof frameworkSvelteKitManifest = frameworkSvelteKitManifest

  async init(_ctx: PluginContext): Promise<void> {}

  classifySymbol(
    symbol: SymbolCandidate<OpaqueAstNode>,
    ctx: FrameworkClassifyContext,
  ): SymbolClassification | null {
    return classifySvelteKitSymbol(symbol, ctx)
  }
}

/** Singleton so `manifest` identity is stable for consumers comparing against the constant. */
export const svelteKitFrameworkPlugin: SvelteKitFrameworkPlugin = new SvelteKitFrameworkPlugin()

export { SvelteKitFrameworkPlugin }
