import { writtenChildren } from "@aburi/tree-sitter-support"
import type { ExtractionContext, ShapeMember, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { nameIn } from "./ast"
import { canonicalText } from "./canonical-text"
import { fieldsOf } from "./extract-symbols"
import { variantsOf } from "./signature"

/**
 * The members of a type declaration, each of which is a data shape: a struct's fields, an enum's
 * variants, a trait's items, and an alias's type. Null for a Symbol that declares no type.
 */
export function describeShape(
  symbol: SymbolCandidate<Node>,
  _ctx: ExtractionContext,
): readonly ShapeMember[] | null {
  const item = symbol.fullNode
  const parameters = item.childForFieldName("type_parameters")
  const generic: ShapeMember[] =
    parameters === null ? [] : [{ name: "<>", text: canonicalText(parameters) }]
  switch (item.type) {
    case "struct_item":
    case "union_item":
      return [...generic, ...fieldsOf(item.childForFieldName("body"))]
    case "enum_item":
      return [
        ...generic,
        ...variantsOf(item).map((variant) => ({ name: variant.name, text: variant.text })),
      ]
    case "trait_item":
      return [...generic, ...traitMembers(item)]
    case "type_item": {
      const type = item.childForFieldName("type")
      return type === null ? null : [...generic, { name: "=", text: `= ${canonicalText(type)}` }]
    }
    default:
      return null
  }
}

// A trait's methods, associated types and constants, each by its name.
function traitMembers(item: Node): ShapeMember[] {
  const body = item.childForFieldName("body")
  return (body === null ? [] : writtenChildren(body)).flatMap((member) => {
    if (member.type === "attribute_item") return []
    const name = nameIn(member)
    const text = canonicalText(
      member,
      member.startIndex,
      member.childForFieldName("body")?.startIndex ?? member.endIndex,
    )
    return [{ name: name ?? text, text }]
  })
}
