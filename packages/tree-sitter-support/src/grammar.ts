import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import type { ParseError, ParseResult, SourceFile } from "@aburi/types"
import { Language, type Node, Parser, type Tree } from "web-tree-sitter"
import { walkDescendants } from "./ast"

const nodeRequire = createRequire(import.meta.url)

const RUNTIME_WASM_PATH = nodeRequire.resolve("web-tree-sitter/web-tree-sitter.wasm")

let runtimeInitPromise: Promise<void> | null = null

function ensureRuntimeInitialized(): Promise<void> {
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

/** What a parse reads off its tree besides the syntax errors the tree holds. */
export type ParsedFileReading = Omit<ParseResult<Tree>, "tree" | "errors">

/**
 * A grammar a package's build copies into its `wasm/`, loaded on first use. Constructing one
 * throws where the file is missing, naming the build that writes it, so a checkout that never
 * built the package fails as it loads rather than on the first file it parses.
 */
export class VendoredGrammar {
  readonly #wasmPath: string
  #language: Promise<Language> | null = null

  constructor(packageName: string, wasmPath: string) {
    if (!existsSync(wasmPath)) {
      throw new Error(
        `${packageName}: no grammar wasm at ${wasmPath}. That directory is build ` +
          `output rather than source: run \`pnpm --filter ${packageName} build\` in a checkout ` +
          "of this repository, or reinstall the package, whose published tarball ships it.",
      )
    }
    this.#wasmPath = wasmPath
  }

  /** The grammar, with the tree-sitter runtime it runs on. A failed load is tried again next time. */
  async load(): Promise<Language> {
    await ensureRuntimeInitialized()
    if (this.#language !== null) return this.#language
    const attempt = readFile(this.#wasmPath)
      .then((bytes) => Language.load(new Uint8Array(bytes)))
      .catch((err: unknown) => {
        this.#language = null
        throw err
      })
    this.#language = attempt
    return attempt
  }

  /**
   * The file parsed, with the syntax errors its tree holds and what `read` takes off the tree.
   * The tree is the caller's to release, unless `read` throws.
   */
  async parse(
    file: SourceFile,
    read: (tree: Tree) => ParsedFileReading,
  ): Promise<ParseResult<Tree>> {
    const language = await this.load()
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
        const reading = read(tree)
        return { tree, errors: syntaxErrorsOf(tree), ...reading }
      } catch (postParseError) {
        tree.delete()
        throw postParseError
      }
    } finally {
      parser.delete()
    }
  }
}

/** Each place the parser recovered from, an error or a missing token, as a recoverable error. */
export function syntaxErrorsOf(tree: Tree): ParseError[] {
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
