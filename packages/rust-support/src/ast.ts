import { isComment, parentOf, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

const RAW_PREFIX = "r#"

/** What an identifier names: `r#async` names `async`, the prefix only letting a keyword be a name. */
export function identifierName(node: Node): string {
  const text = node.text
  return text.startsWith(RAW_PREFIX) ? text.slice(RAW_PREFIX.length) : text
}

/** The name a node's `field` holds, as `identifierName` reads it. */
export function nameIn(node: Node, field = "name"): string | undefined {
  const named = node.childForFieldName(field)
  return named === null ? undefined : identifierName(named)
}

export function parentThroughParentheses(node: Node): Node | null {
  let parent = parentOf(node)
  while (parent?.type === "parenthesized_expression") parent = parentOf(parent)
  return parent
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

/** Whether a parameter is the receiver, `&mut self` or `self: Box<Self>`. */
export function isSelfParameter(parameter: Node): boolean {
  return (
    parameter.type === "self_parameter" ||
    (parameter.type === "parameter" && parameter.childForFieldName("pattern")?.type === "self")
  )
}

/** What a block holds, one statement or expression after another. */
export function statementsOf(block: Node | null): Node[] {
  return block === null ? [] : writtenChildren(block).filter(isStatement)
}

// A `;` that ends nothing is an `empty_statement`.
function isStatement(node: Node): boolean {
  return node.type !== "empty_statement"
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
  const written = block === null ? [] : writtenChildren(block)
  const last = written.findLast(isStatement)
  if (last === undefined || DECLARATIONS.has(last.type)) return null
  if (last.type !== "expression_statement") return last
  if (last.children.some((child) => child?.type === ";")) return null
  if (last !== written.at(-1)) return null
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

/** Whether a function is written `async`. */
export function isAsync(definition: Node): boolean {
  const modifiers = writtenChildren(definition).find((child) => child.type === "function_modifiers")
  return modifiers?.children.some((child) => child?.type === "async") === true
}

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
