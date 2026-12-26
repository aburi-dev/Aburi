import { oncePerNode, type Patch, walkDescendants } from "@aburi/tree-sitter-support"
import type { Parser } from "web-tree-sitter"
import type { CodeToken } from "./code-tokens"

/**
 * Another name in place of the `new` or `make` of each call whose first argument is a value:
 * `new(n + 1)`, and a call of a `make` the code declares itself. The grammar reads the first
 * argument of either as a type, and that of a call to any other name as an expression.
 *
 * Whether an argument is a value is asked of each call alone, not of the file's tree, where one
 * misread call breaks the reading of those around it. An argument that reads as a type is left one,
 * since `new(limit)` does not say which it is.
 */
export function valueArgumentPatches(
  parser: Parser,
  source: string,
  tokens: readonly CodeToken[],
): Patch[] {
  return callsIn(tokens).flatMap((call): Patch[] => {
    const args = argumentsOf(call, source)
    const { start, end, name, stand } = call
    if (reads(parser, `${name}(${args})`) || !reads(parser, `${stand}(${args})`)) return []
    return [{ start, end, text: stand, holds: (tree) => calledNames(tree.rootNode).has(start) }]
  })
}

/** Each builtin the grammar gives a type, and a name of its length that is none. */
const STANDS_IN: ReadonlyMap<string, string> = new Map([
  ["new", "neW"],
  ["make", "makE"],
])

interface BuiltinCall {
  readonly name: string
  readonly stand: string
  readonly start: number
  readonly end: number
  /** Where its arguments are written, inside the parentheses. */
  readonly from: number
  readonly to: number
  /** The calls written in its arguments, but not those in theirs. */
  readonly inside: BuiltinCall[]
}

function callsIn(tokens: readonly CodeToken[]): BuiltinCall[] {
  const calls: BuiltinCall[] = []
  const around: BuiltinCall[] = []
  tokens.forEach(({ text: name, start, end }, index) => {
    const stand = STANDS_IN.get(name)
    const open = tokens[index + 1]
    if (stand === undefined || open?.text !== "(" || open.closedBy === null) return
    const close = tokens[open.closedBy]
    const before = tokens[index - 1]?.text
    if (close === undefined || before === "." || before === "func") return
    const call = { name, stand, start, end, from: open.end, to: close.start, inside: [] }
    while ((around.at(-1)?.to ?? start) < start) around.pop()
    around.at(-1)?.inside.push(call)
    around.push(call)
    calls.push(call)
  })
  return calls
}

// What a call gives back is a value whatever it is given, so a value stands in for each call in the
// arguments of another: however deep calls nest, each piece of the source is read once.
function argumentsOf(call: BuiltinCall, source: string): string {
  let text = ""
  let from = call.from
  for (const { start, to } of call.inside) {
    text += `${source.slice(from, start)}(0`
    from = to
  }
  return text + source.slice(from, call.to)
}

function reads(parser: Parser, expression: string): boolean {
  const tree = parser.parse(`var _ = ${expression}\n`)
  if (tree === null) return false
  const { hasError } = tree.rootNode
  tree.delete()
  return !hasError
}

// Read off one walk of the tree: a search for each name would cost its depth, and calls nest.
const calledNames = oncePerNode((root): ReadonlySet<number> => {
  const starts = new Set<number>()
  for (const node of walkDescendants(root)) {
    if (node.type !== "call_expression") continue
    const callee = node.childForFieldName("function")
    if (callee?.type === "identifier") starts.add(callee.startIndex)
  }
  return starts
})
