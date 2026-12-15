import { type MemberRead, readingMembersOf } from "@aburi/test-support"
import type { Node } from "web-tree-sitter"
import { parseSource } from "./python"

/** `readingMembersOf` tree-sitter's nodes, for the work a run does on a tree. */
export async function readingNodes<T>(onRead: MemberRead<Node>, run: () => Promise<T>): Promise<T> {
  const { tree } = await parseSource("")
  if (tree === null) throw new Error("the parse built no tree")
  return readingMembersOf(Object.getPrototypeOf(tree.rootNode) as Node, onRead, run)
}
