import { line, writtenChildren } from "@aburi/tree-sitter-support"
import { type Decorator, type ShapeMember, UNNAMED_DECORATOR } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { attributesOf } from "./ast"
import { canonicalText } from "./canonical-text"
import { tokenArguments, tokensText } from "./tokens"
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

// What a lint, a formatter or the documentation reads, and no code that uses the item does.
const TOOL_ATTRIBUTES: ReadonlySet<string> = new Set([
  "doc",
  "allow",
  "warn",
  "deny",
  "forbid",
  "expect",
])

const TOOLS: ReadonlySet<string> = new Set(["clippy", "rustfmt", "rustdoc"])

function isForTools({ name, qualifier }: Decorator): boolean {
  return qualifier === undefined ? TOOL_ATTRIBUTES.has(name) : TOOLS.has(qualifier)
}

/**
 * The attributes above a type, as members of its shape. Each trait of a `derive` is a member of its
 * own, since the order they are listed in says nothing.
 */
export function attributeMembers(item: Node): ShapeMember[] {
  return readAttributes(item)
    .filter((attribute) => !isForTools(attribute))
    .flatMap((attribute) => {
      const name = `@${attribute.name}`
      if (attribute.name !== "derive") return [{ name, text: `#[${attribute.raw}]` }]
      return attribute.arguments.map((derived) => ({ name, text: `#[derive(${derived})]` }))
    })
}

/** What a type's body declares, each with the text of the attributes above it. */
export function declarationsIn(body: Node): { node: Node; attributes: string[] }[] {
  const declarations: { node: Node; attributes: string[] }[] = []
  let attributes: string[] = []
  for (const node of writtenChildren(body)) {
    if (node.type === "attribute_item") {
      const [attribute] = writtenChildren(node)
      if (attribute !== undefined && !isForTools(readAttribute(node, attribute))) {
        attributes.push(canonicalText(node))
      }
      continue
    }
    declarations.push({ node, attributes })
    attributes = []
  }
  return declarations
}

// `#[derive(Debug, Clone)]` is given `Debug` and `Clone`; `#[path = "a.rs"]` is given its value.
function argumentsOf(attribute: Node): string[] {
  const value = attribute.childForFieldName("value")
  if (value !== null) return [canonicalText(value)]
  const tree = attribute.childForFieldName("arguments")
  if (tree === null) return []
  return tokenArguments(tree).map((run) => tokensText(tree, run))
}
