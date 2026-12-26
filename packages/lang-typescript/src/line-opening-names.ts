import type { Patch } from "@aburi/tree-sitter-support"
import type { Node, Tree } from "web-tree-sitter"

/**
 * A `_` in place of the first letter of each name that opens a line and that the grammar takes for
 * the `in` or `instanceof` of the line above: the words themselves as a member's name, and a name
 * that goes on from one with something other than a letter (`in_flight`). The grammar ends no
 * statement and no member before one, where TypeScript does.
 */
export function lineOpeningNamePatches(tree: Tree, source: string): Patch[] {
  const patches: Patch[] = []
  for (const match of source.matchAll(OPERATOR_LED_NAME)) {
    const start = match.index
    const [name] = match
    const keyword = OPERATORS.has(name)
    if (keyword && isOperator(tree, start)) continue
    patches.push({
      start,
      end: start + 1,
      text: "_",
      holds: (patched) => {
        const token = patched.rootNode.descendantForIndex(start, start + name.length)
        if (token?.startIndex !== start || token.endIndex !== start + name.length) return false
        return keyword ? namesMember(token) : token.type.endsWith("identifier")
      },
    })
  }
  return patches
}

const OPERATORS: ReadonlySet<string> = new Set(["in", "instanceof"])

// A name after a comment is taken wherever the comment opens, one within a line included: the reparse
// withdraws the patch of a word that is no name.
const OPERATOR_LED_NAME =
  /(?<=(?:^|\*\/)[^\S\n]*)(?:instanceof|in)(?!\p{L})[\p{ID_Continue}$\u200c\u200d]*/gmu

function isOperator(tree: Tree, at: number): boolean {
  const expression = tree.rootNode.descendantForIndex(at, at + 1)?.parent
  return expression?.type === "binary_expression" && !expression.hasError
}

function namesMember(token: Node): boolean {
  return MEMBERS.has(token.parent?.type ?? "") && token.type === "property_identifier"
}

const MEMBERS: ReadonlySet<string> = new Set([
  "abstract_method_signature",
  "method_definition",
  "method_signature",
  "property_signature",
  "public_field_definition",
])
