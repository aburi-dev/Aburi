import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import type { ParseError, ParseResult, SourceFile } from "@aburi/types"
import { Language, type Node, Parser, type Tree } from "web-tree-sitter"
import { walkDescendants } from "./ast"
import { extractImports } from "./imports"

const nodeRequire = createRequire(import.meta.url)

const RUNTIME_WASM_PATH = nodeRequire.resolve("web-tree-sitter/web-tree-sitter.wasm")

// Kept literal: bundlers rewrite only `new URL("<literal>", import.meta.url)` into an emitted asset,
// and a consumer's re-bundle of any other form looks for `wasm/` beside their own bundle.
const PYTHON_WASM_PATH = fileURLToPath(new URL("../wasm/tree-sitter-python.wasm", import.meta.url))

if (!existsSync(PYTHON_WASM_PATH)) {
  throw new Error(
    `@aburi/lang-python: no grammar wasm at ${PYTHON_WASM_PATH}. That directory is build ` +
      "output rather than source: run `pnpm --filter @aburi/lang-python build` in a checkout " +
      "of this repository, or reinstall the package, whose published tarball ships it.",
  )
}

export const PYTHON_FILE_EXTENSIONS: readonly string[] = [".py"]

let runtimeInitPromise: Promise<void> | null = null
let languagePromise: Promise<Language> | null = null

async function ensureRuntimeInitialized(): Promise<void> {
  if (runtimeInitPromise !== null) return runtimeInitPromise
  const attempt = Parser.init({
    locateFile(name: string) {
      if (name === "tree-sitter.wasm" || name === "web-tree-sitter.wasm") return RUNTIME_WASM_PATH
      return name
    },
  }).catch((err: unknown) => {
    runtimeInitPromise = null
    throw err
  })
  runtimeInitPromise = attempt
  return attempt
}

async function loadLanguage(): Promise<Language> {
  if (languagePromise !== null) return languagePromise
  const attempt = readFile(PYTHON_WASM_PATH)
    .then((bytes) => Language.load(new Uint8Array(bytes)))
    .catch((err: unknown) => {
      languagePromise = null
      throw err
    })
  languagePromise = attempt
  return attempt
}

export async function loadGrammar(): Promise<void> {
  await ensureRuntimeInitialized()
  await loadLanguage()
}

export async function parsePythonFile(file: SourceFile): Promise<ParseResult<Tree>> {
  await ensureRuntimeInitialized()
  const language = await loadLanguage()
  const parser = new Parser()
  try {
    parser.setLanguage(language)
    const tree = parser.parse(file.content)
    if (tree === null) {
      return {
        tree: null,
        errors: [
          {
            message: "web-tree-sitter Parser.parse returned null",
            line: 1,
            column: 1,
            recoverable: false,
          },
        ],
        imports: [],
      }
    }
    try {
      return { tree, errors: collectParseErrors(tree), imports: extractImports(tree) }
    } catch (postParseError) {
      tree.delete()
      throw postParseError
    }
  } finally {
    parser.delete()
  }
}

function collectParseErrors(tree: Tree): ParseError[] {
  const root = tree.rootNode
  if (!root.hasError) return []
  const errors: ParseError[] = []
  const report = (node: Node) =>
    errors.push({
      message: node.isError ? "syntax error" : "missing token",
      line: node.startPosition.row + 1,
      column: node.startPosition.column + 1,
      recoverable: true,
    })
  if (root.isError || root.isMissing) report(root)
  for (const node of walkDescendants(root)) if (node.isError || node.isMissing) report(node)
  return errors
}
