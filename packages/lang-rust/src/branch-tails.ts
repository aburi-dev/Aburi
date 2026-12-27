import { tailOf } from "@aburi/rust-support"
import { writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { armsOf } from "./matches"

/** What each way through a branching expression gives back; null for an expression that is a value. */
export function branchTails(node: Node): Node[] | null {
  return tailsOf(node)?.filter((tail) => tail !== null) ?? null
}

function tailsOf(node: Node): (Node | null)[] | null {
  switch (node.type) {
    case "if_expression": {
      const alternative = node.childForFieldName("alternative")
      const [otherwise] = alternative === null ? [] : writtenChildren(alternative)
      return [
        tailOf(node.childForFieldName("consequence")),
        otherwise?.type === "block" ? tailOf(otherwise) : (otherwise ?? null),
      ]
    }
    case "match_expression":
      return armsOf(node).map(({ arm }) => {
        const value = arm.childForFieldName("value")
        return value?.type === "block" ? tailOf(value) : value
      })
    case "block":
      return [tailOf(node)]
    case "unsafe_block":
      return [tailOf(writtenChildren(node)[0] ?? null)]
    case "loop_expression":
    case "return_expression":
      return []
    default:
      return null
  }
}
