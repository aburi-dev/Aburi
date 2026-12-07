import type {
  BodyExtraction,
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
} from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { classifySymbolDropHint, TYPESCRIPT_FILE_DROP_PATTERNS } from "./drop-hints"
import { assertAnswersExitCalls } from "./early-exit"
import { extractSymbols } from "./extract-symbols"
import { langTypescriptManifest } from "./manifest"
import { normalizeAst } from "./normalize-ast"
import { loadGrammars, parseTypescriptFile, TYPESCRIPT_FILE_EXTENSIONS } from "./parser"
import { describeShape } from "./shape"
import { createTsconfigResolver } from "./tsconfig-paths"
import { walkBody } from "./walk-body"

class LangTypescriptPlugin implements LanguagePlugin<Tree, Node> {
  readonly manifest: typeof langTypescriptManifest = langTypescriptManifest
  readonly fileExtensions: string[] = [...TYPESCRIPT_FILE_EXTENSIONS]
  readonly capabilities: LanguageCapabilities = {
    hasDecorators: true,
    hasGenerics: true,
    hasAsync: true,
    hasMacros: false,
    hasPatternMatching: false,
    hasAbstractTypes: true,
    hasModules: true,
    hasNamespaces: true,
    hasTypeParameters: true,
    hasExplicitVisibility: true,
    hasJsDoc: true,
  }
  readonly fileDropPatterns: string[] = [...TYPESCRIPT_FILE_DROP_PATTERNS]

  async init(ctx: PluginContext): Promise<void> {
    assertAnswersExitCalls(ctx.registry)
    // A file's parse budget starts before `parseFile`, and every parser worker runs `init` first.
    await loadGrammars()
  }

  async parseFile(file: SourceFile): Promise<ParseResult<Tree>> {
    return parseTypescriptFile(file)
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
    return createTsconfigResolver(ctx)
  }
}

export const langTypescriptPlugin: LangTypescriptPlugin = new LangTypescriptPlugin()

export { LangTypescriptPlugin }
