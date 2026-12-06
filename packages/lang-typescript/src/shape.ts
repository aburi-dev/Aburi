import type { ExtractionContext, ShapeMember, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { canonicalPlacedText } from "./canonical-text"
import { classifyClassBody } from "./drop-hints"
import { stringValueOf } from "./spelling"

/**
 * The members of an interface, a type alias or a class of fields, read from every declaration of
 * the entity; null for any other declaration, whose body is code or holds Symbols of its own.
 */
export function describeShape(
  symbol: SymbolCandidate<Node>,
  _ctx: ExtractionContext,
): ShapeMember[] | null {
  switch (symbol.kind) {
    case "interface":
    case "type":
      break
    case "class":
      if (classifyClassBody(symbol) === null) return null
      break
    default:
      return null
  }
  const declarations = [
    symbol.fullNode,
    ...(symbol.mergedDeclarations ?? []).map((d) => d.fullNode),
  ]
  const members = declarations.flatMap(declarationMembers)
  if (symbol.kind === "class") {
    for (const decorator of symbol.decorators) {
      members.push({ name: "@", text: `@${decorator.raw}` })
    }
  }
  return members
}

function declarationMembers(node: Node): ShapeMember[] {
  switch (node.type) {
    case "interface_declaration":
      return [
        ...typeParameterMembers(node),
        ...heritageMembers(node, "extends_type_clause", "extends"),
        ...bodyMembers(node.childForFieldName("body")),
      ]
    case "type_alias_declaration":
      return [...typeParameterMembers(node), ...aliasValueMembers(node.childForFieldName("value"))]
    case "class_declaration":
    case "abstract_class_declaration":
    case "class":
      return [
        ...typeParameterMembers(node),
        ...classHeritageMembers(node),
        ...bodyMembers(node.childForFieldName("body")),
      ]
    default:
      return []
  }
}

function typeParameterMembers(node: Node): ShapeMember[] {
  const parameters = node.childForFieldName("type_parameters")
  return parameters === null ? [] : [{ name: "<>", text: canonicalPlacedText(parameters) }]
}

function heritageMembers(owner: Node, clauseType: string, keyword: string): ShapeMember[] {
  return childrenOfType(owner, clauseType).flatMap((clause) => namedTypes(clause, keyword))
}

/** One member per type a clause names, each spelled with the keyword that introduces it. */
function namedTypes(clause: Node, keyword: string): ShapeMember[] {
  return namedChildren(clause).map((type) => ({
    name: keyword,
    text: `${keyword} ${canonicalPlacedText(type)}`,
  }))
}

// A class extends one value, its type arguments beside it in the clause: one member.
function classHeritageMembers(classNode: Node): ShapeMember[] {
  return childrenOfType(classNode, "class_heritage").flatMap((heritage) => [
    ...childrenOfType(heritage, "extends_clause").map((clause) => ({
      name: "extends",
      text: canonicalPlacedText(clause),
    })),
    ...heritageMembers(heritage, "implements_clause", "implements"),
  ])
}

function childrenOfType(node: Node, type: string): Node[] {
  return namedChildren(node).filter((child) => child.type === type)
}

function bodyMembers(body: Node | null): ShapeMember[] {
  if (body === null) return []
  return namedChildren(body).map((member) => ({
    name: memberName(member),
    text: canonicalPlacedText(member),
  }))
}

function memberName(member: Node): string {
  switch (member.type) {
    case "index_signature":
      return "[]"
    case "call_signature":
      return "()"
    case "construct_signature":
      return "new()"
    default: {
      const name = member.childForFieldName("name")
      if (name === null) return canonicalPlacedText(member)
      return stringValueOf(name) ?? canonicalPlacedText(name)
    }
  }
}

function aliasValueMembers(value: Node | null): ShapeMember[] {
  if (value === null) return []
  switch (value.type) {
    case "union_type":
      return constituents(value).map((constituent) => {
        const text = canonicalPlacedText(constituent)
        return { name: text, text: `| ${text}` }
      })
    case "object_type":
      return bodyMembers(value)
    case "intersection_type":
      return constituents(value).flatMap((constituent) =>
        constituent.type === "object_type"
          ? bodyMembers(constituent)
          : [{ name: "&", text: `& ${canonicalPlacedText(constituent)}` }],
      )
    default:
      return [{ name: "=", text: `= ${canonicalPlacedText(value)}` }]
  }
}

/** The grammar nests `A | B | C` as `(A | B) | C`, and a leading `|` as a union of one. */
function constituents(composite: Node): Node[] {
  return namedChildren(composite).flatMap((child) =>
    child.type === composite.type ? constituents(child) : [child],
  )
}

function namedChildren(node: Node): Node[] {
  return node.namedChildren.filter(
    (child): child is Node => child !== null && !child.isMissing && child.type !== "comment",
  )
}
