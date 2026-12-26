import { unwrapValue } from "@aburi/core"
import { writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

export interface CallChain {
  /** What the first call is made on, or the name it calls. */
  readonly root: Node
  /** In the order they are written. */
  readonly calls: readonly Node[]
}

/** The calls `value` is the last of, each made on what the one before gives. */
export function callChainOf(value: Node): CallChain | null {
  if (value.type !== "call_expression") return null
  const calls: Node[] = []
  let root = value
  for (;;) {
    const next = root.childForFieldName(root.type === "call_expression" ? "function" : "object")
    if (next === null) break
    if (root.type === "call_expression") calls.push(root)
    root = unwrapValue(next)
  }
  return { root, calls: calls.reverse() }
}

export function writtenArguments(call: Node): Node[] {
  const list = call.childForFieldName("arguments")
  return list?.type === "arguments" ? writtenChildren(list) : []
}
