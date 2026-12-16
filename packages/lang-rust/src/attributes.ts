import { line, writtenChildren } from "@aburi/tree-sitter-support"
import { type Decorator, UNNAMED_DECORATOR } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { attributesOf } from "./ast"
import { canonicalText } from "./canonical-text"
import { pathSegments } from "./types"

/** The outer attributes written above an item, as decorators, in source order. */
export function readAttributes(item: Node): Decorator[] {
  return attributesOf(item).flatMap((attributeItem) => {
    const [attribute] = writtenChildren(attributeItem)
    return attribute?.type === "attribute" ? [readAttribute(attributeItem, attribute)] : []
  })
}

function readAttribute(attributeItem: Node, attribute: Node): Decorator {
  const [path] = writtenChildren(attribute)
  const segments = path === undefined ? null : pathSegments(path)
  const name = segments?.at(-1) ?? UNNAMED_DECORATOR
  const qualifier = segments === null ? "" : segments.slice(0, -1).join("::")
  return {
    name,
    ...(qualifier.length === 0 ? {} : { qualifier }),
    raw: canonicalText(attribute),
    arguments: argumentsOf(attribute),
    boundary: false,
    line: line(attributeItem),
  }
}

// `#[derive(Debug, Clone)]` is given `Debug` and `Clone`; `#[path = "a.rs"]` is given its value.
function argumentsOf(attribute: Node): string[] {
  const value = attribute.childForFieldName("value")
  if (value !== null) return [canonicalText(value)]
  const tree = attribute.childForFieldName("arguments")
  if (tree === null) return []
  const groups: Node[][] = [[]]
  for (const child of tree.children.slice(1, -1)) {
    if (child === null) continue
    if (child.type === ",") groups.push([])
    else groups.at(-1)?.push(child)
  }
  return groups.flatMap((group) => {
    const [first] = group
    const last = group.at(-1)
    if (first === undefined || last === undefined) return []
    return [canonicalText(tree, first.startIndex, last.endIndex)]
  })
}
