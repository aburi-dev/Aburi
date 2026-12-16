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
import { classifySymbolDropHint, RUST_FILE_DROP_PATTERNS } from "./drop-hints"
import { extractSymbols } from "./extract-symbols"
import { langRustManifest } from "./manifest"
import { normalizeAst } from "./normalize-ast"
import { loadGrammar, parseRustFile, RUST_FILE_EXTENSIONS } from "./parser"
import { createRustResolver } from "./resolver"
import { describeShape } from "./shape"
import { walkBody } from "./walk-body"
import { detectCargoWorkspaces } from "./workspaces"

class LangRustPlugin implements LanguagePlugin<Tree, Node> {
  readonly manifest: typeof langRustManifest = langRustManifest
  readonly fileExtensions: string[] = [...RUST_FILE_EXTENSIONS]
  readonly capabilities: LanguageCapabilities = {
    hasDecorators: true,
    hasGenerics: true,
    hasAsync: true,
    hasMacros: true,
    hasPatternMatching: true,
    hasAbstractTypes: true,
    hasModules: true,
    hasNamespaces: false,
    hasTypeParameters: true,
    hasExplicitVisibility: true,
    hasJsDoc: true,
  }
  readonly fileDropPatterns: string[] = [...RUST_FILE_DROP_PATTERNS]
  // `mod a;` is `a.rs` beside the declaring module, or `a/mod.rs`.
  readonly moduleLayout: FileModuleLayout = { extensions: ["rs"], directoryModule: "mod" }

  async init(_ctx: PluginContext): Promise<void> {
    // A file's parse budget starts before `parseFile`, and every parser worker runs `init` first.
    await loadGrammar()
  }

  async parseFile(file: SourceFile): Promise<ParseResult<Tree>> {
    return parseRustFile(file)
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
    return createRustResolver(ctx)
  }

  detectWorkspaces(ctx: WorkspaceDetectionContext): Promise<readonly DetectedWorkspace[]> {
    return detectCargoWorkspaces(ctx)
  }
}

export const langRustPlugin: LangRustPlugin = new LangRustPlugin()

export { LangRustPlugin }
