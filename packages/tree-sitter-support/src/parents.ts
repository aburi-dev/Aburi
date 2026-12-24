import type { Node } from "web-tree-sitter"
import { writtenChildren } from "./ast"
import { perTree } from "./once"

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
  return passed(node, writtenChildren(node))
}

/** `node.childForFieldName(field)`, for a walk down by fields: `parentOf` then answers for it. */
export function childBelow(node: Node, field: string): Node | null {
  const child = node.childForFieldName(field)
  if (child !== null) parentsIn(node.tree).set(child.id, node)
  return child
}

/** The children of `node` that `keep` takes, tokens among them, for a walk that reads those too. */
export function childrenBelowWhere(node: Node, keep: (child: Node) => boolean): Node[] {
  return passed(node, node.children.filter(keep))
}

function passed(node: Node, children: Node[]): Node[] {
  const parents = parentsIn(node.tree)
  for (const child of children) parents.set(child.id, node)
  return children
}

/**
 * Finds the nearest node above another that `stops` the climb, which is handed the child the climb
 * came from. Every node the climb passes keeps the answer: climbs from many places of a deep tree
 * would each cost its depth.
 */
export function nearestAbove(
  stops: (node: Node, child: Node) => boolean,
): (from: Node) => Node | null {
  const answers = perTree(() => new Map<number, Node | null>())
  return (from) => {
    const known = answers(from.tree)
    const passed: number[] = []
    let child = from
    let found = known.get(child.id)
    while (found === undefined) {
      passed.push(child.id)
      const node = parentOf(child)
      if (node === null || stops(node, child)) {
        found = node
      } else {
        child = node
        found = known.get(child.id)
      }
    }
    for (const id of passed) known.set(id, found)
    return found
  }
}

const parentsIn = perTree(() => new Map<number, Node | null>())
