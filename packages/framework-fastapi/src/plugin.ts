import { routerClassifier, routerCompanions } from "@aburi/python-support"
import type {
  FrameworkClassifyContext,
  FrameworkFileContext,
  FrameworkPlugin,
  OpaqueAstNode,
  PluginContext,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { FASTAPI } from "./fastapi"
import { frameworkFastapiManifest } from "./manifest"

const classify = routerClassifier(FASTAPI)

class FastapiFrameworkPlugin implements FrameworkPlugin<OpaqueAstNode> {
  readonly manifest: typeof frameworkFastapiManifest = frameworkFastapiManifest

  async init(_ctx: PluginContext): Promise<void> {}

  companionFiles(ctx: FrameworkFileContext): readonly string[] {
    return routerCompanions(ctx, FASTAPI)
  }

  classifySymbol(
    symbol: SymbolCandidate<OpaqueAstNode>,
    ctx: FrameworkClassifyContext,
  ): SymbolClassification | null {
    return classify(symbol, ctx)
  }
}

/** Singleton so `manifest` identity is stable for consumers comparing against the constant. */
export const fastapiFrameworkPlugin: FastapiFrameworkPlugin = new FastapiFrameworkPlugin()
export { FastapiFrameworkPlugin }
