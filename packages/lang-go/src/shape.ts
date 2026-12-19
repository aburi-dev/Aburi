import { writtenChildren } from "@aburi/tree-sitter-support"
import type { ExtractionContext, ShapeMember, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { declaredNames } from "./ast"
import { canonicalText } from "./canonical-text"

/**
 * The members of a type declaration, each of which is a data shape: a struct's fields, an
 * interface's methods and embedded types, and any other type's underlying type. Null for a Symbol
 * that declares no type.
 */
export function describeShape(
  symbol: SymbolCandidate<Node>,
  _ctx: ExtractionContext,
): readonly ShapeMember[] | null {
  const spec = symbol.fullNode
  if (spec.type !== "type_spec" && spec.type !== "type_alias") return null
  const type = spec.childForFieldName("type")
  if (type === null) return null
  const parameters = spec.childForFieldName("type_parameters")
  const generic: ShapeMember[] =
    parameters === null ? [] : [{ name: "<>", text: canonicalText(parameters) }]
  if (spec.type === "type_spec" && type.type === "struct_type") {
    return [...generic, ...structMembers(type)]
  }
  if (spec.type === "type_spec" && type.type === "interface_type") {
    return [...generic, ...interfaceMembers(type)]
  }
  return [...generic, { name: "=", text: `= ${canonicalText(type)}` }]
}

// `a, b int` declares two fields of one type; an embedded field is named by the type it embeds.
function structMembers(struct: Node): ShapeMember[] {
  const list = writtenChildren(struct).find((child) => child.type === "field_declaration_list")
  return (list === undefined ? [] : writtenChildren(list)).flatMap((declaration) => {
    if (declaration.type !== "field_declaration") return []
    const type = declaration.childForFieldName("type")
    const tag = declaration.childForFieldName("tag")
    const typed = [type, tag].flatMap((node) => (node === null ? [] : [canonicalText(node)]))
    const names = declaredNames(declaration)
    if (names.length === 0) {
      const text = canonicalText(declaration)
      return [{ name: type === null ? text : canonicalText(type), text }]
    }
    return names.map((name) => ({ name: name.text, text: [name.text, ...typed].join(" ") }))
  })
}

function interfaceMembers(type: Node): ShapeMember[] {
  return writtenChildren(type).map((element) => {
    const text = canonicalText(element)
    const name = element.type === "method_elem" ? element.childForFieldName("name")?.text : null
    return { name: name ?? text, text }
  })
}
