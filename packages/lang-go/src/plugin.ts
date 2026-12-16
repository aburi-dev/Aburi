import type {
  BodyExtraction,
  DetectedWorkspace,
  DirectoryPackageLayout,
  DropHint,
  ExtractionContext,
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
import { classifySymbolDropHint, GO_FILE_DROP_PATTERNS } from "./drop-hints"
import { extractSymbols } from "./extract-symbols"
import { langGoManifest } from "./manifest"
import { normalizeAst } from "./normalize-ast"
import { GO_FILE_EXTENSIONS, loadGrammar, parseGoFile } from "./parser"
import { createGoResolver } from "./resolver"
import { describeShape } from "./shape"
import { walkBody } from "./walk-body"
import { detectGoWorkspaces } from "./workspaces"

class LangGoPlugin implements LanguagePlugin<Tree, Node> {
  readonly manifest: typeof langGoManifest = langGoManifest
  readonly fileExtensions: string[] = [...GO_FILE_EXTENSIONS]
  readonly capabilities: LanguageCapabilities = {
    hasDecorators: false,
    hasGenerics: true,
    hasAsync: false,
    hasMacros: false,
    hasPatternMatching: false,
    hasAbstractTypes: true,
    hasModules: true,
    hasNamespaces: false,
    hasTypeParameters: true,
    hasExplicitVisibility: false,
    hasJsDoc: true,
  }
  readonly fileDropPatterns: string[] = [...GO_FILE_DROP_PATTERNS]
  // A package is every file of a directory: what one declares, the others read by name alone.
  readonly moduleLayout: DirectoryPackageLayout = { extensions: ["go"], directoryPackage: true }

  async init(_ctx: PluginContext): Promise<void> {
    // A file's parse budget starts before `parseFile`, and every parser worker runs `init` first.
    await loadGrammar()
  }

  async parseFile(file: SourceFile): Promise<ParseResult<Tree>> {
    return parseGoFile(file)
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
    return createGoResolver(ctx)
  }

  detectWorkspaces(ctx: WorkspaceDetectionContext): Promise<readonly DetectedWorkspace[]> {
    return detectGoWorkspaces(ctx)
  }
}

export const langGoPlugin: LangGoPlugin = new LangGoPlugin()

export { LangGoPlugin }
