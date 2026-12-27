import { Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { attributesOf } from "./ast"
import { tokenArguments } from "./tokens"
import { pathSegments } from "./types"

// The last segment names it whichever harness runs it: `#[tokio::test]`, `#[test_log::test]`.
const TEST_ATTRIBUTES: ReadonlySet<string> = new Set([
  "test",
  "bench",
  "rstest",
  "test_case",
  "test_matrix",
  "wasm_bindgen_test",
  "quickcheck",
  "proptest",
])

/** Whether the attributes above an item say that only a test build or a test harness runs it. */
export function isMarkedTest(item: Node): boolean {
  return attributesOf(item).some((written) => {
    const attribute = attributeIn(written)
    if (attribute === null) return false
    const name = nameOf(attribute)
    return name === "cfg" ? needsTestBuild(attribute) : TEST_ATTRIBUTES.has(name)
  })
}

/** Whether a file or a module opens with `#![cfg(test)]`. */
export function opensAsTest(holder: Node): boolean {
  return writtenChildren(holder).some((child) => {
    const attribute = child.type === "inner_attribute_item" ? attributeIn(child) : null
    return attribute !== null && nameOf(attribute) === "cfg" && needsTestBuild(attribute)
  })
}

function attributeIn(written: Node): Node | null {
  return writtenChildren(written).find((child) => child.type === "attribute") ?? null
}

function nameOf(attribute: Node): string {
  const [path] = writtenChildren(attribute)
  return (path === undefined ? null : pathSegments(path))?.at(-1) ?? ""
}

// `cfg(test)` and `cfg(all(test, unix))`; what `any(test, …)` or `not(test)` guards is built
// without the tests too.
function needsTestBuild(cfg: Node): boolean {
  const held = cfg.childForFieldName("arguments")
  const unread = new Unread(held === null ? [] : [held])
  for (const tree of unread) {
    for (const [predicate, operands] of tokenArguments(tree)) {
      if (operands === undefined && predicate?.text === "test") return true
      if (operands?.type === "token_tree" && predicate?.text === "all") unread.add([operands])
    }
  }
  return false
}
