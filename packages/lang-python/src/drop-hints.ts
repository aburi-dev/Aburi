import { definitionOf, isPlaceholder, statementsOf } from "@aburi/python-support"
import {
  nearestAbove,
  throughParentheses,
  Unread,
  walkDescendants,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import {
  ABSTRACT_DECLARATION_DERIVED_BY,
  type DropHint,
  type ExtractionContext,
  type SymbolCandidate,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { assignedNames, assignedValueOfStatement, assignmentOf, holdsValue } from "./declarations"

/** The modules `protoc` and its gRPC plugin generate, which say so by name alone. */
export const PYTHON_FILE_DROP_PATTERNS: readonly string[] = ["**/*_pb2.py", "**/*_pb2_grpc.py"]

export function classifySymbolDropHint(
  symbol: SymbolCandidate<Node>,
  _ctx: ExtractionContext,
): DropHint | null {
  if (symbol.decorators.some((d) => d.boundary)) return null
  switch (symbol.kind) {
    case "class":
      // A class a framework answers requests with is configured by its attributes alone.
      return symbol.extKind === null ? classifyClassBody(symbol) : null
    case "function":
    case "method":
      return classifyFunctionBody(symbol)
    case "constructor":
      return standsInForNone(symbol) ? classifyFunctionBody(symbol) : null
    default:
      return null
  }
}

/** A class whose bodies declare data alone: "pure constants" where every value is a literal. */
export function classifyClassBody(symbol: SymbolCandidate<Node>): DropHint | null {
  const bodies = declarationsOf(symbol)
    .filter((declaration) => declaration.type === "class_definition")
    .flatMap((declaration) => declaration.childForFieldName("body") ?? [])
  if (bodies.length === 0) return null
  let fields = 0
  let constants = true
  for (const statement of bodies.flatMap(statementsOf)) {
    if (isPlaceholder(statement)) continue
    if (definitionOf(statement).type === "class_definition") continue
    if (assignedNames(statement) === null) return null
    const value = assignedValueOfStatement(statement)
    if (value?.type === "lambda") return null
    fields++
    const annotated = assignmentOf(statement)?.childForFieldName("type") !== null
    if (annotated || value === null || !isLiteral(value)) constants = false
  }
  if (fields === 0) return null
  return { reason: constants ? "pure constants" : "pure DTO", category: "B" }
}

function isLiteral(value: Node): boolean {
  const unread = new Unread([value])
  for (const at of unread) {
    const parts = partsOfLiteral(throughParentheses(at))
    if (parts === null) return false
    unread.add(parts)
  }
  return true
}

// What must be a literal for the value to be one; null for a value that is none whatever it holds.
function partsOfLiteral(written: Node): readonly Node[] | null {
  switch (written.type) {
    case "integer":
    case "float":
    case "true":
    case "false":
    case "none":
    case "string":
    case "concatenated_string":
      return holdsValue(written) ? [] : null
    case "tuple":
    case "list":
    case "set":
      return writtenChildren(written)
    case "unary_operator": {
      const argument = written.childForFieldName("argument")
      return argument === null ? null : [argument]
    }
    default:
      return null
  }
}

function classifyFunctionBody(symbol: SymbolCandidate<Node>): DropHint | null {
  if (symbol.derivedBy.includes(ABSTRACT_DECLARATION_DERIVED_BY)) return null
  const declarations = [symbol, ...(symbol.mergedDeclarations ?? [])]
  const empty = declarations.every(
    ({ fullNode, bodyNode }) => bodyNode !== null && runsNothing(fullNode, bodyNode),
  )
  return empty ? { reason: "empty body", category: "B" } : null
}

const enclosingClass = nearestAbove((node) => node.type === "class_definition")

// An empty `__init__` does what a class without one does only where the class inherits none and it
// takes the instance alone.
function standsInForNone(symbol: SymbolCandidate<Node>): boolean {
  const written = declarationsOf(symbol).filter(({ type }) => type === "function_definition")
  return written.every((definition) => {
    const parameters = definition.childForFieldName("parameters")
    if (parameters !== null && writtenChildren(parameters).length > 1) return false
    const owner = enclosingClass(definition)
    return owner === null || !inheritsFromAClass(owner)
  })
}

function inheritsFromAClass(classNode: Node): boolean {
  const superclasses = classNode.childForFieldName("superclasses")
  if (superclasses === null) return false
  return writtenChildren(superclasses).some(
    (written) =>
      written.type !== "keyword_argument" &&
      written.type !== "dictionary_splat" &&
      throughParentheses(written).text !== "object",
  )
}

// A parameter's default and annotation run where the function is defined, and the walk reads them
// on the function's own Symbol, so dropping the Symbol would drop what they call.
function runsNothing(definition: Node, body: Node): boolean {
  if (definition.type !== "function_definition") return false
  if (!statementsOf(body).every(isPlaceholder)) return false
  const parameters = definition.childForFieldName("parameters")
  if (parameters === null) return true
  for (const node of walkDescendants(parameters)) if (node.type === "call") return false
  return true
}

function declarationsOf(symbol: SymbolCandidate<Node>): Node[] {
  return [symbol.fullNode, ...(symbol.mergedDeclarations ?? []).map((d) => d.fullNode)]
}
