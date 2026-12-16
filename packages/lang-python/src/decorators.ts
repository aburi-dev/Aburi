import { line, throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import { type Decorator, UNNAMED_DECORATOR } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { decoratorNodesOf } from "./ast"
import { canonicalText } from "./canonical-text"

/** The decorators written above a definition statement, in source order. */
export function readDecorators(statement: Node): Decorator[] {
  return decoratorNodesOf(statement).flatMap((decorator) => {
    const read = readDecorator(decorator)
    return read === null ? [] : [read]
  })
}

function readDecorator(decorator: Node): Decorator | null {
  const [written] = writtenChildren(decorator)
  if (written === undefined) return null
  const inner = throughParentheses(written)
  const called = inner.type === "call" ? inner.childForFieldName("function") : null
  const named = called === null ? inner : throughParentheses(called)
  const args = inner.type === "call" ? inner.childForFieldName("arguments") : null
  return {
    name: leafName(named),
    ...qualifierOf(named),
    raw: canonicalText(written),
    arguments: args === null ? [] : writtenChildren(args).map((arg) => canonicalText(arg)),
    boundary: false,
    line: line(decorator),
  }
}

function leafName(node: Node): string {
  if (node.type === "identifier") return node.text
  if (node.type === "attribute") {
    const attribute = node.childForFieldName("attribute")
    if (attribute !== null) return attribute.text
  }
  return UNNAMED_DECORATOR
}

function qualifierOf(node: Node): { qualifier?: string } {
  if (node.type !== "attribute") return {}
  const object = node.childForFieldName("object")
  if (object === null) return {}
  const qualifier = canonicalText(object)
  return qualifier.length === 0 ? {} : { qualifier }
}
