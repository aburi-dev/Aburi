import { fileURLToPath } from "node:url"
import { VendoredGrammar } from "@aburi/tree-sitter-support"
import type { ParseResult, SourceFile } from "@aburi/types"
import type { Tree } from "web-tree-sitter"
import { extractImports } from "./imports"

// Kept literal: bundlers rewrite only `new URL("<literal>", import.meta.url)` into an emitted asset,
// and a consumer's re-bundle of any other form looks for `wasm/` beside their own bundle.
const PYTHON_GRAMMAR = new VendoredGrammar(
  "@aburi/lang-python",
  fileURLToPath(new URL("../wasm/tree-sitter-python.wasm", import.meta.url)),
)

export const PYTHON_FILE_EXTENSIONS: readonly string[] = [".py"]

export async function loadGrammar(): Promise<void> {
  await PYTHON_GRAMMAR.load()
}

export function parsePythonFile(file: SourceFile): Promise<ParseResult<Tree>> {
  return PYTHON_GRAMMAR.parse(file, (tree) => ({ imports: extractImports(tree) }))
}
