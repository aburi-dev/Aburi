import { isComment, parentOf, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

export function parentThroughParentheses(node: Node): Node | null {
  let parent = parentOf(node)
  while (parent?.type === "parenthesized_expression") parent = parentOf(parent)
  return parent
}

/** The statements a block or a clause holds, written one after another. */
export function statementsOf(holder: Node | null): Node[] {
  if (holder === null) return []
  const list = writtenChildren(holder).find((child) => child.type === "statement_list")
  return list === undefined ? [] : writtenChildren(list)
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
