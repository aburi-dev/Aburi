import { type Descent, resultOf } from "@aburi/core"
import type { Node, Tree } from "web-tree-sitter"

/** What `make` makes for a tree, kept as long as the tree is. */
export function perTree<T extends {}>(make: () => T): (tree: Tree) => T {
  const made = new WeakMap<Tree, T>()
  return (tree) => {
    let kept = made.get(tree)
    if (kept === undefined) {
      kept = make()
      made.set(tree, kept)
    }
    return kept
  }
}

/** `read`, which reads each node once. */
export function oncePerNode<T>(read: (node: Node) => T): (node: Node) => T {
  const answersIn = perTree(() => new Map<number, { readonly answer: T }>())
  return (node) => {
    const answers = answersIn(node.tree)
    let known = answers.get(node.id)
    if (known === undefined) {
      known = { answer: read(node) }
      answers.set(node.id, known)
    }
    return known.answer
  }
}

/**
 * `walk`, which goes below each node once: a walk begun at every call of a chain would read the
 * calls inside each of them over again.
 */
export function walkedOnce<T>(walk: (node: Node) => Descent<T>): (node: Node) => Descent<T> {
  const answersIn = perTree(() => new Map<number, { readonly answer: T }>())
  return function* (node) {
    const answers = answersIn(node.tree)
    let known = answers.get(node.id)
    if (known === undefined) {
      known = { answer: yield* resultOf(walk(node)) }
      answers.set(node.id, known)
    }
    return known.answer
  }
}
