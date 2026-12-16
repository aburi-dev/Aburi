import type {
  BodyExtraction,
  DetectedWorkspace,
  DropHint,
  ExtractionContext,
  FileModuleLayout,
  ImportResolver,
  ImportResolverContext,
  LanguageCapabilities,
  LanguagePlugin,
  ParseResult,
  PluginContext,
  ShapeMember,
  SourceFile,
  SymbolCandidate,
  WalkContext,
  WorkspaceDetectionContext,
} from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { classifySymbolDropHint, PYTHON_FILE_DROP_PATTERNS } from "./drop-hints"
import { extractSymbols } from "./extract-symbols"
import { langPythonManifest } from "./manifest"
import { normalizeAst } from "./normalize-ast"
import { loadGrammar, PYTHON_FILE_EXTENSIONS, parsePythonFile } from "./parser"
import { createPythonResolver } from "./resolver"
import { describeShape } from "./shape"
import { walkBody } from "./walk-body"
import { detectPythonWorkspaces } from "./workspaces"

class LangPythonPlugin implements LanguagePlugin<Tree, Node> {
  readonly manifest: typeof langPythonManifest = langPythonManifest
  readonly fileExtensions: string[] = [...PYTHON_FILE_EXTENSIONS]
  readonly capabilities: LanguageCapabilities = {
    hasDecorators: true,
    hasGenerics: true,
    hasAsync: true,
    hasMacros: false,
    hasPatternMatching: true,
    hasAbstractTypes: true,
    hasModules: true,
    hasNamespaces: false,
    hasTypeParameters: true,
    hasExplicitVisibility: false,
    hasJsDoc: true,
  }
  readonly fileDropPatterns: string[] = [...PYTHON_FILE_DROP_PATTERNS]
  readonly moduleLayout: FileModuleLayout = { extensions: ["py"], directoryModule: "__init__" }

  async init(_ctx: PluginContext): Promise<void> {
    // A file's parse budget starts before `parseFile`, and every parser worker runs `init` first.
    await loadGrammar()
  }

  async parseFile(file: SourceFile): Promise<ParseResult<Tree>> {
    return parsePythonFile(file)
  }

  releaseTree(tree: Tree): void {
    tree.delete()
  }

  extractSymbols(tree: Tree, ctx: ExtractionContext): SymbolCandidate<Node>[] {
    return extractSymbols(tree, ctx)
  }

  walkBody(symbol: SymbolCandidate<Node>, ctx: WalkContext<Node>): BodyExtraction {
    return walkBody(symbol, ctx)
  }

  normalizeAst(symbol: SymbolCandidate<Node>): string {
    return normalizeAst(symbol)
  }

  symbolDropHint(symbol: SymbolCandidate<Node>, ctx: ExtractionContext): DropHint | null {
    return classifySymbolDropHint(symbol, ctx)
  }

  describeShape(
    symbol: SymbolCandidate<Node>,
    ctx: ExtractionContext,
  ): readonly ShapeMember[] | null {
    return describeShape(symbol, ctx)
  }

  createImportResolver(ctx: ImportResolverContext): ImportResolver {
    return createPythonResolver(ctx)
  }

  detectWorkspaces(ctx: WorkspaceDetectionContext): Promise<readonly DetectedWorkspace[]> {
    return detectPythonWorkspaces(ctx)
  }
}

export const langPythonPlugin: LangPythonPlugin = new LangPythonPlugin()

export { LangPythonPlugin }
