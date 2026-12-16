import { throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import type { ExtractionContext, ShapeMember, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { definitionOf, isPlaceholder, statementsOf } from "./ast"
import { canonicalText } from "./canonical-text"
import { assignedNames, assignmentOf } from "./declarations"
import { classifyClassBody } from "./drop-hints"

/**
 * The members of the declarations of the entity that are data shapes: a protocol or a typed dict,
 * a type alias, and a class of fields. Null where it declares none.
 */
export function describeShape(
  symbol: SymbolCandidate<Node>,
  _ctx: ExtractionContext,
): readonly ShapeMember[] | null {
  const ofFields = symbol.kind === "class" && classifyClassBody(symbol) !== null
  const shaped = symbol.kind === "interface" || ofFields
  const declarations = [
    symbol.fullNode,
    ...(symbol.mergedDeclarations ?? []).map((d) => d.fullNode),
  ]
  let described = false
  const members: ShapeMember[] = []
  for (const declaration of declarations) {
    const declared =
      symbol.kind === "type"
        ? aliasMembers(declaration)
        : shaped && declaration.type === "class_definition"
          ? classMembers(declaration)
          : null
    if (declared === null) continue
    described = true
    members.push(...declared)
  }
  if (!described) return null
  if (ofFields) {
    for (const decorator of symbol.decorators)
      members.push({ name: "@", text: `@${decorator.raw}` })
  }
  return members
}

function classMembers(definition: Node): ShapeMember[] {
  const superclasses = definition.childForFieldName("superclasses")
  const body = definition.childForFieldName("body")
  return [
    ...typeParameterMembers(definition),
    ...(superclasses === null ? [] : writtenChildren(superclasses).map(baseMember)),
    ...(body === null ? [] : statementsOf(body).flatMap(bodyMember)),
  ]
}

// A base is extended; a keyword the class statement passes, `total=False` or `metaclass=M`, is
// named by its keyword.
function baseMember(written: Node): ShapeMember {
  const text = canonicalText(written)
  if (written.type !== "keyword_argument") return { name: "extends", text: `extends ${text}` }
  return { name: written.childForFieldName("name")?.text ?? text, text }
}

function bodyMember(statement: Node): ShapeMember[] {
  if (isPlaceholder(statement)) return []
  const definition = definitionOf(statement)
  if (definition.type === "function_definition") {
    const name = definition.childForFieldName("name")?.text
    const end =
      definition.childForFieldName("return_type") ?? definition.childForFieldName("parameters")
    if (name === undefined || end === null) return []
    return [{ name, text: canonicalText(definition, statement.startIndex, end.endIndex) }]
  }
  const [name] = assignedNames(statement) ?? []
  if (name !== undefined) return [{ name, text: canonicalText(statement) }]
  const text = canonicalText(statement)
  return text.length === 0 ? [] : [{ name: text, text }]
}

function typeParameterMembers(definition: Node): ShapeMember[] {
  const parameters = definition.childForFieldName("type_parameters")
  return parameters === null ? [] : [{ name: "<>", text: canonicalText(parameters) }]
}

function aliasMembers(statement: Node): ShapeMember[] | null {
  const value =
    statement.type === "type_alias_statement"
      ? statement.childForFieldName("right")
      : (assignmentOf(statement)?.childForFieldName("right") ?? null)
  if (value === null) return null
  const left =
    statement.type === "type_alias_statement" ? statement.childForFieldName("left") : null
  const generic = left === null ? undefined : writtenChildren(left)[0]
  const parameters =
    generic?.type === "generic_type"
      ? writtenChildren(generic).find((c) => c.type === "type_parameter")
      : undefined
  return [
    ...(parameters === undefined ? [] : [{ name: "<>", text: canonicalText(parameters) }]),
    ...valueMembers(value),
  ]
}

function valueMembers(value: Node): ShapeMember[] {
  const constituents = unionConstituents(value)
  if (constituents.length > 1) {
    return constituents.map((constituent) => {
      const text = canonicalText(constituent)
      return { name: text, text: `| ${text}` }
    })
  }
  return [{ name: "=", text: `= ${canonicalText(value)}` }]
}

function unionConstituents(node: Node): Node[] {
  const written = node.type === "type" ? (writtenChildren(node)[0] ?? node) : node
  const inner = throughParentheses(written)
  if (inner.type !== "binary_operator" || inner.childForFieldName("operator")?.type !== "|") {
    return [inner]
  }
  const left = inner.childForFieldName("left")
  const right = inner.childForFieldName("right")
  return [
    ...(left === null ? [] : unionConstituents(left)),
    ...(right === null ? [] : unionConstituents(right)),
  ]
}
