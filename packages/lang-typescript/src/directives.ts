import type { Tree } from "web-tree-sitter"
import { isDirective } from "./ast-helpers"

/** Strictness is the engine's, and an ES module's whatever it writes: it says nothing of where a module runs. */
const ENGINE_DIRECTIVES: ReadonlySet<string> = new Set(["use strict"])

/**
 * The directives a module opens with that a bundler or a framework reads: the strings its first
 * statements are, each as written between its quotes, since one spelled with an escape is none.
 */
export function moduleDirectives(tree: Tree): string[] {
  const directives: string[] = []
  for (const statement of tree.rootNode.namedChildren) {
    if (statement === null || SKIPPED.has(statement.type)) continue
    if (!isDirective(statement)) break
    const literal = statement.namedChildren.find((child) => child?.type === "string")
    const written = literal?.text.slice(1, -1) ?? ""
    if (written !== "" && !ENGINE_DIRECTIVES.has(written)) directives.push(written)
  }
  return directives
}

const SKIPPED: ReadonlySet<string> = new Set(["comment", "hash_bang_line"])
