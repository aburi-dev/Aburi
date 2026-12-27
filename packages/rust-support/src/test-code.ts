import { nearestAbove, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { attributesOf } from "./ast"
import { pathSegments } from "./types"

// The last segment names it whichever harness runs it: `#[tokio::test]`, `#[test_log::test]`.
const TEST_ATTRIBUTES: ReadonlySet<string> = new Set(["test", "bench", "rstest", "test_case"])

/** Whether a test build alone has an item, by an attribute of its own or of what it is written in. */
export function isTestCode(item: Node): boolean {
  for (let at: Node | null = item; at !== null; at = holderAbove(at)) {
    if (attributesOf(at).some(marksTest)) return true
  }
  return false
}

const HOLDERS: ReadonlySet<string> = new Set(["mod_item", "impl_item"])

const holderAbove = nearestAbove((node) => HOLDERS.has(node.type))

function marksTest(written: Node): boolean {
  const attribute = writtenChildren(written).find((child) => child.type === "attribute")
  const [path] = attribute === undefined ? [] : writtenChildren(attribute)
  const name = (path === undefined ? null : pathSegments(path))?.at(-1) ?? ""
  if (name !== "cfg") return TEST_ATTRIBUTES.has(name)
  return needsTestBuild(attribute?.childForFieldName("arguments") ?? null)
}

// `cfg(test)` and `cfg(all(test, unix))`; what `any(test, …)` or `not(test)` guards is built
// without the tests too.
function needsTestBuild(predicates: Node | null): boolean {
  const unread = new Unread(predicates === null ? [] : [predicates])
  for (const listed of unread) {
    const tokens = writtenChildren(listed)
    for (const [at, token] of tokens.entries()) {
      const operands = tokens[at + 1]?.type === "token_tree" ? tokens[at + 1] : undefined
      if (operands === undefined && token.text === "test") return true
      if (operands !== undefined && token.text === "all") unread.add([operands])
    }
  }
  return false
}
