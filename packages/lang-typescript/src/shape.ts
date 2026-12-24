import { Unread } from "@aburi/tree-sitter-support"
import type { ExtractionContext, ShapeMember, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { canonicalPlacedText } from "./canonical-text"
import { classifyClassBody } from "./drop-hints"
import { stringValueOf } from "./spelling"
import { isPrimaryType, typeInParentheses } from "./type-parentheses"

/**
 * The members of the declarations of the entity that are data shapes: each interface, type alias
 * and class of fields it declares, whichever declaration leads it. Null where it declares none: a
 * function, a class that declares behaviour, a namespace alone, a re-export.
 */
export function describeShape(
  symbol: SymbolCandidate<Node>,
  _ctx: ExtractionContext,
): readonly ShapeMember[] | null {
  const ofFields = symbol.kind === "class" && classifyClassBody(symbol) !== null
  const declarations = [
    symbol.fullNode,
    ...(symbol.mergedDeclarations ?? []).map((d) => d.fullNode),
  ]
  let described = false
  const members: ShapeMember[] = []
  for (const declaration of declarations) {
    const declared = declarationMembers(declaration, ofFields)
    if (declared === null) continue
    described = true
    members.push(...declared)
  }
  if (!described) return null
  if (ofFields) {
    for (const decorator of symbol.decorators) {
      members.push({ name: "@", text: `@${decorator.raw}` })
    }
  }
  return members
}

// A namespace merged with an interface holds statements, which are Symbols of their own.
function declarationMembers(node: Node, ofFields: boolean): ShapeMember[] | null {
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
      if (!ofFields) return null
      return [
        ...typeParameterMembers(node),
        ...classHeritageMembers(node),
        ...bodyMembers(node.childForFieldName("body")),
      ]
    default:
      return null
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

function aliasValueMembers(written: Node | null): ShapeMember[] {
  if (written === null) return []
  const value = aliasedValue(written)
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

/**
 * The grammar nests `A | B | C` as `(A | B) | C`, and a leading `|` as a union of one. Parentheses
 * around a constituent group it apart only where they hold a looser operator.
 */
function constituents(composite: Node): Node[] {
  const members: Node[] = []
  const unread = new Unread(namedChildren(composite))
  for (const written of unread) {
    const child = ungrouped(written, composite.type)
    if (child.type === composite.type) unread.add(namedChildren(child))
    else members.push(child)
  }
  return members
}

// A leading `|` or `&` gives its one constituent a level of its own.
function aliasedValue(written: Node): Node {
  let value = ungrouped(written, null)
  while (value.type === "union_type" || value.type === "intersection_type") {
    const [only, ...more] = constituents(value)
    if (only === undefined || more.length > 0) return value
    value = ungrouped(only, null)
  }
  return value
}

// `("a" | "b")` as the whole value, `A | (B | C)`, `A | (B & C)` and `Base & ({ y: U })` read as the
// parentheses were not there; `Base & (A | B)` does not.
function ungrouped(node: Node, operator: string | null): Node {
  let current = node
  for (let held = typeInParentheses(current); held !== null; held = typeInParentheses(current)) {
    if (operator !== null && held.type !== operator && !bindsTighter(held, operator)) break
    current = held
  }
  return current
}

function bindsTighter(type: Node, operator: string): boolean {
  return isPrimaryType(type) || (operator === "union_type" && type.type === "intersection_type")
}

function namedChildren(node: Node): Node[] {
  return node.namedChildren.filter(
    (child): child is Node => child !== null && !child.isMissing && child.type !== "comment",
  )
}
