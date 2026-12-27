import { isComment, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { canonicalText } from "./canonical-text"

/** The bracketed tokens a macro is given, brackets included: the grammar parses none of them. */
export function macroTokensOf(call: Node): Node | null {
  return writtenChildren(call).find((child) => child.type === "token_tree") ?? null
}

/** What a macro's or an attribute's brackets hold, one run of tokens for each argument. */
export function tokenArguments(tree: Node): Node[][] {
  const held = tree.children
    .slice(1, -1)
    .filter((child): child is Node => child !== null && !isComment(child))
  const runs: Node[][] = [[]]
  for (const { token, inTypes } of readTokens(held)) {
    if (token.type === "," && !inTypes) runs.push([])
    else runs.at(-1)?.push(token)
  }
  return runs.filter((run) => run.length > 0)
}

/** The text of a run of `tree`'s tokens, `canonicalText`'s `budget` applied. */
export function tokensText(tree: Node, run: readonly Node[], budget?: number): string {
  const [first, last] = [run[0], run.at(-1)]
  if (first === undefined || last === undefined) return ""
  return canonicalText(tree, first.startIndex, last.endIndex, budget)
}

/**
 * The run as an operand of a comparison: in parentheses where it holds an operator that binds no
 * tighter than one.
 */
export function comparedText(tree: Node, run: readonly Node[], budget?: number): string {
  const text = tokensText(tree, run, budget)
  const isLoose = [...readTokens(run)].some(
    ({ token, inTypes }) => !inTypes && LOOSE_OPERATORS.has(token.type),
  )
  return isLoose ? `(${text})` : text
}

const LOOSE_OPERATORS: ReadonlySet<string> = new Set([
  "||",
  "&&",
  "==",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
  "..",
  "..=",
])

// A `<` is a comparison's but after `::`, where it opens type arguments: `HashMap::<K, V>::new()`.
function* readTokens(run: readonly Node[]): Generator<{ token: Node; inTypes: boolean }> {
  let depth = 0
  let before: string | null = null
  for (const token of run) {
    const { type } = token
    if (type === "<" && (depth > 0 || before === "::")) depth++
    yield { token, inTypes: depth > 0 }
    if (type === ">" || type === ">>") depth = Math.max(0, depth - type.length)
    before = type
  }
}
