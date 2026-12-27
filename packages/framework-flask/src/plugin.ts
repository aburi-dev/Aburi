import { classViewClassifier, routerClassifier, routerCompanions } from "@aburi/python-support"
import type {
  FrameworkClassifyContext,
  FrameworkFileContext,
  FrameworkPlugin,
  OpaqueAstNode,
  PluginContext,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { frameworkFlaskManifest } from "./manifest"
import { FLASK_ROUTERS } from "./routers"
import { FLASK_VIEWS } from "./views"

const classifyRouter = routerClassifier(FLASK_ROUTERS)
const classifyView = classViewClassifier(FLASK_VIEWS)

class FlaskFrameworkPlugin implements FrameworkPlugin<OpaqueAstNode> {
  readonly manifest: typeof frameworkFlaskManifest = frameworkFlaskManifest

  async init(_ctx: PluginContext): Promise<void> {}

  companionFiles(ctx: FrameworkFileContext): readonly string[] {
    return routerCompanions(ctx, FLASK_ROUTERS)
  }

  classifySymbol(
    symbol: SymbolCandidate<OpaqueAstNode>,
    ctx: FrameworkClassifyContext,
  ): SymbolClassification | null {
    return classifyRouter(symbol, ctx) ?? classifyView(symbol, ctx)
  }
}

/** Singleton so `manifest` identity is stable for consumers comparing against the constant. */
export const flaskFrameworkPlugin: FlaskFrameworkPlugin = new FlaskFrameworkPlugin()
export { FlaskFrameworkPlugin }
