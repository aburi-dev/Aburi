import type { ExtractionContext, WrittenSourceRange } from "@aburi/types"
import type { Node } from "web-tree-sitter"

/** The named children the parser wrote, comments aside. */
export function writtenChildren(node: Node): Node[] {
  return node.namedChildren.filter((child): child is Node => child !== null && !isComment(child))
}

export function isComment(node: Node): boolean {
  return node.type === "line_comment" || node.type === "block_comment"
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

/** The nodes a field holds, without the punctuation a repeated field also holds. */
export function fieldChildren(node: Node, field: string): Node[] {
  return node
    .childrenForFieldName(field)
    .filter((child): child is Node => child?.isNamed === true && !isComment(child))
}

/** The `#[…]` attributes written above an item, in source order, comments between them aside. */
export function attributesOf(item: Node): Node[] {
  const attributes: Node[] = []
  for (let at = item.previousNamedSibling; at !== null; at = at.previousNamedSibling) {
    if (isComment(at)) continue
    if (at.type !== "attribute_item") break
    attributes.unshift(at)
  }
  return attributes
}

/** What a block holds, one statement or expression after another. */
export function statementsOf(block: Node | null): Node[] {
  return block === null ? [] : writtenChildren(block).filter((child) => !isEmptyStatement(child))
}

function isEmptyStatement(node: Node): boolean {
  return node.type === "empty_statement"
}

/** The expression a statement position holds: `f();` and `match x {…}` alike. */
export function expressionOf(statement: Node): Node {
  if (statement.type !== "expression_statement") return statement
  return writtenChildren(statement)[0] ?? statement
}

/**
 * The expression whose value the block gives back: its last, written without a `;`. A block-like
 * expression the block ends with is one too, as `match` and `if` give their arm's or branch's value.
 */
export function tailOf(block: Node | null): Node | null {
  const last = statementsOf(block).at(-1)
  if (last === undefined || DECLARATIONS.has(last.type)) return null
  if (last.type !== "expression_statement") return last
  if (last.children.some((child) => child?.type === ";")) return null
  if (last.nextSibling?.type === "empty_statement") return null
  return expressionOf(last)
}

const DECLARATIONS: ReadonlySet<string> = new Set([
  "let_declaration",
  "function_item",
  "struct_item",
  "enum_item",
  "union_item",
  "impl_item",
  "trait_item",
  "type_item",
  "const_item",
  "static_item",
  "mod_item",
  "use_declaration",
  "macro_definition",
  "attribute_item",
])

/** The text a `pub`, `pub(crate)` or `pub(in path)` modifier writes, or null for none. */
export function visibilityModifierOf(item: Node): Node | null {
  return writtenChildren(item).find((child) => child.type === "visibility_modifier") ?? null
}

export const WILDCARD = "_"

/** The items a module or a block declares by name. */
export const ITEM_TYPES: ReadonlySet<string> = new Set([
  "function_item",
  "struct_item",
  "enum_item",
  "union_item",
  "trait_item",
  "type_item",
  "const_item",
  "static_item",
  "mod_item",
])
