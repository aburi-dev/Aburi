import type { Node, Tree } from "web-tree-sitter"
import { writtenChildren } from "./ast"

/**
 * The node `node` is written in. web-tree-sitter finds `node.parent` by descending from the root,
 * which climbing out of many places of a deep tree repeats at every step, so what is known of a
 * tree's parents is kept.
 */
export function parentOf(node: Node): Node | null {
  const parents = parentsIn(node.tree)
  let parent = parents.get(node.id)
  if (parent === undefined) {
    parent = node.parent
    parents.set(node.id, parent)
  }
  return parent
}

/** `writtenChildren`, for a walk down a whole tree: `parentOf` then answers for each it passed. */
export function childrenBelow(node: Node): Node[] {
  return passedFrom(node, writtenChildren(node))
}

/** `children` of `node`, for a walk that picks its own: `parentOf` then answers for each. */
export function passedFrom(node: Node, children: Node[]): Node[] {
  const parents = parentsIn(node.tree)
  for (const child of children) parents.set(child.id, node)
  return children
}

const PARENTS_BY_TREE = new WeakMap<Tree, Map<number, Node | null>>()

function parentsIn(tree: Tree): Map<number, Node | null> {
  let parents = PARENTS_BY_TREE.get(tree)
  if (parents === undefined) {
    parents = new Map()
    PARENTS_BY_TREE.set(tree, parents)
  }
  return parents
}
