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
    const mayExtendDjango = ctx.component?.frameworks.includes("django") === true
    if (!mayExtendDjango && !isWrittenAgainstDjango(ctx.imports)) return []
    // The classes views extend and are guarded by, and the settings a module starts from.
    return companionFilesOf(ctx, (name) => /^[A-Z]/.test(name))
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
