import { asSyntaxNode } from "@aburi/core"
import type { ExtractionContext, WrittenSourceRange } from "@aburi/types"
import type { Node } from "web-tree-sitter"

/** What a framework plugin is handed as an opaque node, read as the parser's; null for any other value. */
export function asParserNode(value: unknown): Node | null {
  return asSyntaxNode(value) === null ? null : (value as Node)
}

/** The named children the parser wrote, comments aside. */
export function writtenChildren(node: Node): Node[] {
  return node.namedChildren.filter((child): child is Node => child !== null && !isComment(child))
}

export function isComment(node: Node): boolean {
  return COMMENT_TYPES.has(node.type)
}

// Rust's grammar tells a line comment from a block comment; Go's and Python's write either as one.
const COMMENT_TYPES: ReadonlySet<string> = new Set(["comment", "line_comment", "block_comment"])

export function line(node: Node): number {
  return node.startPosition.row + 1
}

/** Whether a node ends on a later line than it starts on. */
export function isOverLines(node: Node): boolean {
  return node.endPosition.row > node.startPosition.row
}

export function sourceRange(
  first: Node,
  ctx: Pick<ExtractionContext, "file">,
  last: Node = first,
): WrittenSourceRange {
  return {
    file: ctx.file.path,
    startLine: first.startPosition.row + 1,
    endLine: last.endPosition.row + 1,
    startColumn: null,
    endColumn: null,
  }
}

/** `(x)` read as `x`, however many parentheses are written around it. */
export function throughParentheses(node: Node): Node {
  let current = node
  while (current.type === "parenthesized_expression") {
    const [inner] = writtenChildren(current)
    if (inner === undefined) return current
    current = inner
  }
  return current
}

/** The node past each pair of parentheses around it that `heldBy` reads what it holds instead of. */
export function throughRedundantParentheses(
  node: Node,
  heldBy: (parenthesized: Node) => Node | null,
): Node {
  let current = node
  while (current.type === "parenthesized_expression") {
    const held = heldBy(current)
    if (held === null) return current
    current = held
  }
  return current
}

/** Every node below `node`, in the order the source writes them. */
export function* walkDescendants(node: Node): Generator<Node> {
  const cursor = node.walk()
  try {
    let depth = 0
    for (;;) {
      if (depth > 0 || cursor.currentNode.id !== node.id) yield cursor.currentNode
      if (cursor.gotoFirstChild()) {
        depth++
        continue
      }
      while (!cursor.gotoNextSibling()) {
        if (depth === 0 || !cursor.gotoParent()) return
        depth--
      }
      if (depth === 0) return
    }
  } finally {
    cursor.delete()
  }
}
