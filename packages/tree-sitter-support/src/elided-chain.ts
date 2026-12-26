import { type Descent, descend, normalizeRuleText, RULE_TEXT_LIMIT, resultOf } from "@aburi/core"
import type { Node } from "web-tree-sitter"
import { walkedOnce } from "./once"

/** One link of a postfix chain: what it is written on, and what it adds, as `.find` or `?`. */
export interface ChainLink {
  readonly on: Node
  readonly adds: string
}

/** A pair of brackets without what it holds: `(…)`, or `()` for one that holds nothing. */
export function elidedBrackets(open: string, close: string, holds: boolean): string {
  return `${open}${holds ? "…" : ""}${close}`
}

/**
 * Reads a chain of calls as rule text that names what is called and leaves out what it is given,
 * `repo.find(…).await` for `repo.find(id).await`, so an edit to an argument is no edit of the text.
 * `linkOf` reads a link off a node, or null for what the chain begins at, which `textOf` spells.
 */
export function elidedChains(
  linkOf: (node: Node) => ChainLink | null,
  textOf: (node: Node) => string,
): (node: Node) => string {
  const read = walkedOnce(function* (node: Node): Descent<string> {
    const link = linkOf(node)
    if (link === null) return textOf(node)
    const before = yield* resultOf(read(link.on))
    // What follows is cut off a rule's text, so a chain of any length is read a link at a time.
    return before.length > 2 * RULE_TEXT_LIMIT ? before : `${before}${link.adds}`
  })
  return (node) => normalizeRuleText(descend(read(node)))
}
