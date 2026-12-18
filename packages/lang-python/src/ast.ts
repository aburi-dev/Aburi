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

/** A definition with the decorators written above it, as one node. */
export function definitionOf(node: Node): Node {
  return node.type === "decorated_definition"
    ? (node.childForFieldName("definition") ?? node)
    : node
}

export function decoratorNodesOf(statement: Node): Node[] {
  if (statement.type !== "decorated_definition") return []
  return writtenChildren(statement).filter((child) => child.type === "decorator")
}

/** The statements a block holds, written one after another. */
export function statementsOf(block: Node | null): Node[] {
  return block === null ? [] : writtenChildren(block)
}

// A string a statement holds on its own is a docstring or a value nothing reads: it runs no code.
export function isLoneString(statement: Node): boolean {
  if (statement.type !== "expression_statement") return false
  const [only, ...more] = writtenChildren(statement)
  return more.length === 0 && (only?.type === "string" || only?.type === "concatenated_string")
}

const DOCUMENTED_BODIES: ReadonlySet<string> = new Set(["function_definition", "class_definition"])

/** The string a module, a class or a function opens with, which Python keeps as its `__doc__`. */
export function isDocstring(statement: Node): boolean {
  if (!isLoneString(statement)) return false
  const holder = statement.parent
  if (holder === null) return false
  const documents =
    holder.type === "module" ||
    (holder.type === "block" && DOCUMENTED_BODIES.has(holder.parent?.type ?? ""))
  return documents && writtenChildren(holder)[0]?.id === statement.id
}

/** `pass`, `...`, or a docstring: a statement that only fills a block. */
export function isPlaceholder(statement: Node): boolean {
  if (statement.type === "pass_statement") return true
  if (isLoneString(statement)) return true
  if (statement.type !== "expression_statement") return false
  const [only, ...more] = writtenChildren(statement)
  return more.length === 0 && only?.type === "ellipsis"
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

/** The function and class definitions a walk does not enter: each is a scope of its own. */
export const SCOPE_TYPES: ReadonlySet<string> = new Set([
  "function_definition",
  "class_definition",
  "lambda",
])

/** The dotted name a `dotted_name`, an `identifier` or an `attribute` of names spells, or null. */
export function dottedName(node: Node): string | null {
  switch (node.type) {
    case "identifier":
      return node.text
    case "dotted_name": {
      const parts = writtenChildren(node).map((part) => part.text)
      return parts.length === 0 ? null : parts.join(".")
    }
    case "attribute": {
      const object = node.childForFieldName("object")
      const attribute = node.childForFieldName("attribute")
      if (object === null || attribute === null) return null
      const head = dottedName(object)
      return head === null ? null : `${head}.${attribute.text}`
    }
    default:
      return null
  }
}
