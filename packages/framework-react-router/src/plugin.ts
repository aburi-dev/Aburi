import type {
  FrameworkClassifyContext,
  FrameworkFileContext,
  FrameworkPlugin,
  OpaqueAstNode,
  PluginContext,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { classifyReactRouterSymbol, reactRouterCompanions } from "./classify"
import { frameworkReactRouterManifest } from "./manifest"

class ReactRouterFrameworkPlugin implements FrameworkPlugin<OpaqueAstNode> {
  readonly manifest: typeof frameworkReactRouterManifest = frameworkReactRouterManifest

  async init(_ctx: PluginContext): Promise<void> {}

  companionFiles(ctx: FrameworkFileContext): readonly string[] {
    return reactRouterCompanions(ctx)
  }

  classifySymbol(
    symbol: SymbolCandidate<OpaqueAstNode>,
    ctx: FrameworkClassifyContext,
  ): SymbolClassification | null {
    return classifyReactRouterSymbol(symbol, ctx)
  }
}

/** Singleton so `manifest` identity is stable for consumers comparing against the constant. */
export const reactRouterFrameworkPlugin: ReactRouterFrameworkPlugin =
  new ReactRouterFrameworkPlugin()

export { ReactRouterFrameworkPlugin }
