import type { DropHint, ExtractionContext, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { bodyNodesOf, firstNonCommentChild } from "./ast-helpers"
import { fieldHoldsAFunction } from "./class-members"
import { extendedValueOf } from "./receiver-type"
import { parameterDefaultsRecordAnything } from "./walk-body"

export const TYPESCRIPT_FILE_DROP_PATTERNS: readonly string[] = [
  "**/*.d.ts",
  "**/*.d.mts",
  "**/*.d.cts",
]

export function classifySymbolDropHint(
  symbol: SymbolCandidate<Node>,
  _ctx: ExtractionContext,
): DropHint | null {
  if (symbol.decorators.some((d) => d.boundary)) return null
  switch (symbol.kind) {
    case "interface":
      return { reason: "interface (data model)", category: "B" }
    case "type":
      return { reason: "type alias", category: "B" }
    case "class":
      return classifyClassBody(symbol)
    case "method":
    case "function":
      return classifyFunctionBody(symbol)
    case "constructor":
      return classifyConstructorBody(symbol)
    default:
      return null
  }
}

export function classifyClassBody(symbol: SymbolCandidate<Node>): DropHint | null {
  const bodies = bodyNodesOf(symbol).filter((body) => body.type === "class_body")
  if (bodies.length === 0) return null

  let allStaticLiteral = true
  let hasAnyField = false
  for (const member of bodies.flatMap((body) => body.namedChildren)) {
    if (member === null) continue
    switch (member.type) {
      case "method_definition":
      case "method_signature":
      case "abstract_method_signature":
      case "class_static_block":
        return null
      case "public_field_definition":
        if (fieldHoldsAFunction(member)) return null
        hasAnyField = true
        if (!isConstantLikeField(member)) allStaticLiteral = false
        break
      case "comment":
        break
      default:
        allStaticLiteral = false
        break
    }
  }
  if (!hasAnyField) return null
  if (allStaticLiteral) return { reason: "pure constants", category: "B" }
  return { reason: "pure DTO", category: "B" }
}

function isConstantLikeField(field: Node): boolean {
  let hasStatic = false
  let hasReadonly = false
  for (const child of field.children) {
    if (child === null) continue
    if (child.type === "static") hasStatic = true
    else if (child.type === "readonly") hasReadonly = true
  }
  if (!hasStatic && !hasReadonly) return false
  const value = field.childForFieldName("value")
  if (value === null) return false
  return isLiteralNode(value)
}

function isLiteralNode(node: Node): boolean {
  switch (node.type) {
    case "number":
    case "string":
    case "template_string":
    case "true":
    case "false":
    case "null":
    case "undefined":
    case "regex":
      return true
    case "unary_expression":
      return isSignedNumber(node)
    default:
      return false
  }
}

function isSignedNumber(node: Node): boolean {
  const operator = node.childForFieldName("operator")?.type
  return (
    (operator === "-" || operator === "+") && node.childForFieldName("argument")?.type === "number"
  )
}

function classifyFunctionBody(symbol: SymbolCandidate<Node>): DropHint | null {
  const bodies = bodyNodesOf(symbol)
  if (bodies.length === 0 || !bodies.every(runsNothing)) return null
  return { reason: "empty body", category: "B" }
}

// An empty constructor does what a class without one does only where any caller may call it with
// nothing, and where it stands in for no inherited one.
function classifyConstructorBody(symbol: SymbolCandidate<Node>): DropHint | null {
  if (symbol.visibility !== "public") return null
  const declarations = [symbol, ...(symbol.mergedDeclarations ?? [])]
  if (declarations.some(({ fullNode }) => declaresParameter(fullNode))) return null
  const classNode = symbol.fullNode.parent?.parent
  return classNode && extendedValueOf(classNode) !== null ? null : classifyFunctionBody(symbol)
}

function declaresParameter(construction: Node): boolean {
  const parameters = construction.childForFieldName("parameters")
  return parameters !== null && firstNonCommentChild(parameters) !== null
}

// A parameter default runs on every call that omits its argument, and the walk reads it on the
// function's own Symbol, so dropping the Symbol would drop what the default calls.
function runsNothing(body: Node): boolean {
  return isEmptyBlock(body) && !parameterDefaultsRecordAnything(body)
}

function isEmptyBlock(body: Node): boolean {
  if (body.type !== "statement_block" && body.type !== "class_body") return false
  return !body.namedChildren.some(
    (c) => c !== null && c.type !== "comment" && c.type !== "hash_bang_line",
  )
}
