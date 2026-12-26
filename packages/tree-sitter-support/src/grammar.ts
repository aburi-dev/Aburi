import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import type { ParseError, ParseResult, SourceFile } from "@aburi/types"
import { Language, type Node, Parser, type Tree } from "web-tree-sitter"
import { walkDescendants } from "./ast"
import { describeError } from "./files"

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
 * Reads again a source whose first tree holds a syntax error, where a language writes what its
 * grammar does not know yet. Null keeps the first tree.
 */
export type Repair = (parser: Parser, first: Tree, source: string) => Tree | null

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
    repair: Repair = () => null,
  ): Promise<ParseResult<Tree>> {
    const language = await this.load()
    const parser = new Parser()
    try {
      parser.setLanguage(language)
      const first = parser.parse(file.content)
      if (first === null) {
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
      const { tree, errors } = repaired(parser, first, file.content, repair)
      try {
        const reading = read(tree)
        return { tree, errors: [...errors, ...syntaxErrorsOf(tree)], ...reading }
      } catch (postParseError) {
        tree.delete()
        throw postParseError
      }
    } finally {
      parser.delete()
    }
  }
}

function repaired(
  parser: Parser,
  first: Tree,
  source: string,
  repair: Repair,
): { tree: Tree; errors: ParseError[] } {
  if (!first.rootNode.hasError) return { tree: first, errors: [] }
  try {
    const second = repair(parser, first, source)
    if (second === null) return { tree: first, errors: [] }
    first.delete()
    return { tree: second, errors: [] }
  } catch (error) {
    const message = `reparse failed, keeping the parse without it: ${describeError(error)}`
    return { tree: first, errors: [{ message, line: 1, column: 1, recoverable: true }] }
  }
}

/** Each place the parser recovered from, an error or a missing token, as a recoverable error. */
export function syntaxErrorsOf(tree: Tree): ParseError[] {
  return recoveredNodes(tree).map((node) => ({
    message: node.isError ? "syntax error" : "missing token",
    line: node.startPosition.row + 1,
    column: node.startPosition.column + 1,
    recoverable: true,
  }))
}

/** How broken a tree reads: the places the parser recovered from, then how much text they cover. */
export function syntaxDamage(tree: Tree): readonly [number, number] {
  const nodes = recoveredNodes(tree)
  return [nodes.length, nodes.reduce((sum, node) => sum + node.endIndex - node.startIndex, 0)]
}

function recoveredNodes(tree: Tree): Node[] {
  const root = tree.rootNode
  if (!root.hasError) return []
  return [root, ...walkDescendants(root)].filter((node) => node.isError || node.isMissing)
}
