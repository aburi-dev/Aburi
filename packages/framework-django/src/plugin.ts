import { companionFilesOf } from "@aburi/python-support"
import type {
  FrameworkClassifyContext,
  FrameworkFileContext,
  FrameworkPlugin,
  OpaqueAstNode,
  PluginContext,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { classifyDjangoSymbol, isWrittenAgainstDjango } from "./classify"
import { frameworkDjangoManifest } from "./manifest"

class DjangoFrameworkPlugin implements FrameworkPlugin<OpaqueAstNode> {
  readonly manifest: typeof frameworkDjangoManifest = frameworkDjangoManifest

  async init(_ctx: PluginContext): Promise<void> {}

  companionFiles(ctx: FrameworkFileContext): readonly string[] {
    return isWrittenAgainstDjango(ctx.imports) ? companionFilesOf(ctx) : []
  }

  classifySymbol(
    symbol: SymbolCandidate<OpaqueAstNode>,
    ctx: FrameworkClassifyContext,
  ): SymbolClassification | null {
    return classifyDjangoSymbol(symbol, ctx)
  }
}

/** Singleton so `manifest` identity is stable for consumers comparing against the constant. */
export const djangoFrameworkPlugin: DjangoFrameworkPlugin = new DjangoFrameworkPlugin()
export { DjangoFrameworkPlugin }
