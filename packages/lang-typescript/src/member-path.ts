import { decodeStringLiteral, isQnameSegment, unwrapValue } from "@aburi/core"
import type { Node } from "web-tree-sitter"
import { hasErrorChild } from "./ast-helpers"

/** A name or `this`, and the members read off it. */
export interface MemberPath {
  readonly head: Node
  readonly members: readonly string[]
}

/** What `a.b["c"]` reads, or null where reaching it runs code. */
export function readMemberPath(expression: Node): MemberPath | null {
  const members: string[] = []
  for (let node = unwrapValue(expression); ; ) {
    if (node.type === "identifier" || node.type === "this") return { head: node, members }
    const segment = memberSegmentOf(node)
    const object = node.childForFieldName("object")
    if (segment === null || object === null) return null
    members.unshift(segment)
    node = unwrapValue(object)
  }
}

/** The names `a.b["c"]` spells, or null for what is no member of a named receiver. */
export function memberPathOf(expression: Node): readonly string[] | null {
  const read = readMemberPath(expression)
  if (read?.head.type !== "identifier" || read.members.length === 0) return null
  return [read.head.text, ...read.members]
}

function memberSegmentOf(node: Node): string | null {
  if (node.type === "subscript_expression") return subscriptSegment(node)
  const property = node.type === "member_expression" ? node.childForFieldName("property") : null
  if (property?.type !== "property_identifier") return null
  return isQnameSegment(property.text) ? property.text : null
}

/** The name a bracketed member spells: `a["b"]` is `b`. */
export function subscriptSegment(node: Node): string | null {
  const key = subscriptKey(node)
  return key !== null && isQnameSegment(key) ? key : null
}

/** The string a bracketed member writes between its brackets, a name or not: `a[":id"]` is `:id`. */
export function subscriptKey(node: Node): string | null {
  if (hasErrorChild(node)) return null
  const index = node.childForFieldName("index")
  if (index === null) return null
  if (index.type !== "string" && index.type !== "template_string") return null
  const { value, whole } = decodeStringLiteral(index)
  return whole ? value : null
}
