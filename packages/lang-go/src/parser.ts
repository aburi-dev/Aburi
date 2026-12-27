import { fileURLToPath } from "node:url"
import { extractImports } from "@aburi/go-support"
import { type ParsedFileReading, VendoredGrammar } from "@aburi/tree-sitter-support"
import type { ParseResult, SourceFile } from "@aburi/types"
import type { Tree } from "web-tree-sitter"
import { withNewerSyntax } from "./newer-syntax"
import { separatePackageOf } from "./package-clause"

// Kept literal: bundlers rewrite only `new URL("<literal>", import.meta.url)` into an emitted asset,
// and a consumer's re-bundle of any other form looks for `wasm/` beside their own bundle.
const GO_GRAMMAR = new VendoredGrammar(
  "@aburi/lang-go",
  fileURLToPath(new URL("../wasm/tree-sitter-go.wasm", import.meta.url)),
)

export const GO_FILE_EXTENSIONS: readonly string[] = [".go"]

export async function loadGrammar(): Promise<void> {
  await GO_GRAMMAR.load()
}

export function parseGoFile(file: SourceFile): Promise<ParseResult<Tree>> {
  const read = (tree: Tree): ParsedFileReading => {
    const separatePackage = separatePackageOf(tree, file.path)
    return {
      imports: extractImports(tree),
      ...(separatePackage === undefined ? {} : { separatePackage }),
    }
  }
  return GO_GRAMMAR.parse(file, read, withNewerSyntax)
}
