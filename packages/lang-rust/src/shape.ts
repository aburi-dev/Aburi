import { writtenChildren } from "@aburi/tree-sitter-support"
import type { ExtractionContext, ShapeMember, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { nameIn } from "./ast"
import { attributeMembers } from "./attributes"
import { canonicalText } from "./canonical-text"
import { holdsFields } from "./drop-hints"
import { fieldsOf } from "./extract-symbols"
import { variantsOf } from "./signature"

/**
 * The members of each type declaration of the entity, whichever declaration leads it: a struct's
 * fields, an enum's variants, a trait's items, and an alias's type, beside its type parameters. The
 * attributes above it are members but for an enum's and a unit struct's, whose Symbols are kept and
 * carry them as decorators. Null where it declares none.
 */
export function describeShape(
  symbol: SymbolCandidate<Node>,
  _ctx: ExtractionContext,
): readonly ShapeMember[] | null {
  const shapes = [symbol, ...(symbol.mergedDeclarations ?? [])]
    .map(({ fullNode }) => typeMembers(fullNode))
    .filter((members) => members !== null)
  return shapes.length === 0 ? null : shapes.flat()
}

function typeMembers(item: Node): ShapeMember[] | null {
  const parameters = item.childForFieldName("type_parameters")
  const generic: ShapeMember[] =
    parameters === null ? [] : [{ name: "<>", text: canonicalText(parameters) }]
  switch (item.type) {
    case "struct_item":
    case "union_item":
      return [
        ...generic,
        ...(holdsFields(item) ? attributeMembers(item) : []),
        ...fieldsOf(item.childForFieldName("body")),
      ]
    case "enum_item":
      return [
        ...generic,
        ...variantsOf(item).map(({ name, attributes, text }) => ({
          name,
          text: [...attributes, text].join(" "),
        })),
      ]
    case "trait_item":
      return [...generic, ...attributeMembers(item), ...traitMembers(item)]
    case "type_item": {
      const type = item.childForFieldName("type")
      return type === null
        ? null
        : [...generic, ...attributeMembers(item), { name: "=", text: `= ${canonicalText(type)}` }]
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
