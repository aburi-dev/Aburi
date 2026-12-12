import type { ExtractionContext, WrittenSourceRange } from "@aburi/types"
import type { Node } from "web-tree-sitter"

/** The named children the parser wrote, comments aside. */
export function writtenChildren(node: Node): Node[] {
  return node.namedChildren.filter((child): child is Node => child !== null && !isComment(child))
}

export function isComment(node: Node): boolean {
  return node.type === "comment"
}

export function line(node: Node): number {
  return node.startPosition.row + 1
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

export function parentThroughParentheses(node: Node): Node | null {
  let parent = node.parent
  while (parent?.type === "parenthesized_expression") parent = parent.parent
  return parent
}

/** The statements a block or a clause holds, written one after another. */
export function statementsOf(holder: Node | null): Node[] {
  if (holder === null) return []
  const list = writtenChildren(holder).find((child) => child.type === "statement_list")
  return list === undefined ? [] : writtenChildren(list)
}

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

/** The specs a declaration writes, one or in a parenthesized list: `var x = 1`, `var ( … )`. */
export function specsOf(declaration: Node, specType: string): Node[] {
  return writtenChildren(declaration).flatMap((child) =>
    child.type === specType
      ? [child]
      : child.type.endsWith("_spec_list")
        ? writtenChildren(child).filter((inner) => inner.type === specType)
        : [],
  )
}

/** The nodes a field holds, without the commas a comma-separated field also holds. */
export function fieldChildren(node: Node, field: string): Node[] {
  return node
    .childrenForFieldName(field)
    .filter((child): child is Node => child?.isNamed === true && !isComment(child))
}

/** The names a spec, a field or a parameter declares, in the order written. */
export function declaredNames(node: Node): Node[] {
  return fieldChildren(node, "name")
}

/** The identifiers an expression list on the left of `:=` or `=` writes, `_` included. */
export function leftNames(left: Node | null): (Node | null)[] {
  if (left === null) return []
  return writtenChildren(left).map((written) => (written.type === "identifier" ? written : null))
}

/** The expressions an expression list writes; a single expression where no list is written. */
export function expressionsOf(node: Node | null): Node[] {
  if (node === null) return []
  return node.type === "expression_list" ? writtenChildren(node) : [node]
}

export const BLANK = "_"
