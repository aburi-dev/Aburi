import { fileURLToPath } from "node:url"
import { extractImports } from "@aburi/rust-support"
import { VendoredGrammar } from "@aburi/tree-sitter-support"
import type { ParseResult, SourceFile } from "@aburi/types"
import type { Tree } from "web-tree-sitter"

// Kept literal: bundlers rewrite only `new URL("<literal>", import.meta.url)` into an emitted asset,
// and a consumer's re-bundle of any other form looks for `wasm/` beside their own bundle.
const RUST_GRAMMAR = new VendoredGrammar(
  "@aburi/lang-rust",
  fileURLToPath(new URL("../wasm/tree-sitter-rust.wasm", import.meta.url)),
)

export const RUST_FILE_EXTENSIONS: readonly string[] = [".rs"]

export async function loadGrammar(): Promise<void> {
  await RUST_GRAMMAR.load()
}

export function parseRustFile(file: SourceFile): Promise<ParseResult<Tree>> {
  return RUST_GRAMMAR.parse(file, (tree) => ({ imports: extractImports(tree) }))
}
