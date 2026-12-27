import {
  type SyntaxNode,
  statementCall,
  unwrapValue,
  walkNodes,
  writtenChildren,
} from "./syntax-node"

const STATEMENTS: ReadonlySet<string> = new Set(["expression_statement", "return_statement"])

/** What holds statements that run as part of the ones around them, which a function's body does not. */
const BLOCKS: ReadonlySet<string> = new Set([
  "program",
  "statement_block",
  "if_statement",
  "else_clause",
  "for_statement",
  "for_in_statement",
  "while_statement",
  "do_statement",
  "try_statement",
  "catch_clause",
  "finally_clause",
  "switch_statement",
  "switch_body",
  "switch_case",
  "switch_default",
  "labeled_statement",
])

/** The calls `block`'s own statements make, or the one a concise arrow's body is. */
export function callsRunBy(block: SyntaxNode): SyntaxNode[] {
  if (!BLOCKS.has(block.type)) return callOf(block)
  return statementsRunBy(block)
    .filter((node) => STATEMENTS.has(node.type))
    .flatMap(callOf)
}

/** What `block` holds, each statement followed by what the blocks of its own hold. */
export function statementsRunBy(block: SyntaxNode): SyntaxNode[] {
  return [...walkNodes(block, (node) => BLOCKS.has(node.type))].slice(1)
}

/** What a function's own statements return, or what the body of a concise arrow is. */
export function valuesReturnedBy(fn: SyntaxNode): SyntaxNode[] {
  const body = fn.childForFieldName("body")
  if (body === null) return []
  if (!BLOCKS.has(body.type)) return [unwrapValue(body)]
  return [...walkNodes(body, (node) => BLOCKS.has(node.type))]
    .filter((node) => node.type === "return_statement")
    .flatMap((statement) => writtenChildren(statement).slice(0, 1))
    .map(unwrapValue)
}

function callOf(statement: SyntaxNode): SyntaxNode[] {
  const call = statementCall(statement)
  return call === null ? [] : [call]
}

/** The names a function binds, as its parameters and in its own statements. */
export function namesBoundIn(fn: SyntaxNode): ReadonlySet<string> {
  const bare = fn.childForFieldName("parameter")
  const parameters = bare === null ? writtenChildren(fn.childForFieldName("parameters")) : [bare]
  const body = fn.childForFieldName("body")
  const declared = body === null ? [] : namesDeclaredBy(body)
  return new Set([...parameters.flatMap(boundNames), ...declared])
}

/** The names a statement declares, itself or in the blocks it holds. */
export function namesDeclaredBy(statement: SyntaxNode): string[] {
  const holds = (node: SyntaxNode) => BLOCKS.has(node.type) || node.type === "export_statement"
  return [...walkNodes(statement, holds)].flatMap(namesOfDeclaration)
}

function namesOfDeclaration(node: SyntaxNode): string[] {
  switch (node.type) {
    case "lexical_declaration":
    case "variable_declaration":
      return writtenChildren(node).flatMap((declarator) => namesUnder(declarator, "name"))
    case "function_declaration":
    case "generator_function_declaration":
    case "class_declaration": {
      const name = node.childForFieldName("name")
      return name === null ? [] : [name.text]
    }
    case "for_in_statement":
      return node.childForFieldName("kind") === null ? [] : namesUnder(node, "left")
    case "catch_clause":
      return namesUnder(node, "parameter")
    default:
      return []
  }
}

function boundNames(pattern: SyntaxNode): string[] {
  switch (pattern.type) {
    case "identifier":
    case "shorthand_property_identifier_pattern":
      return [pattern.text]
    case "required_parameter":
    case "optional_parameter":
      return namesUnder(pattern, "pattern")
    case "assignment_pattern":
    case "object_assignment_pattern":
      return namesUnder(pattern, "left")
    case "pair_pattern":
      return namesUnder(pattern, "value")
    case "object_pattern":
    case "array_pattern":
    case "rest_pattern":
      return writtenChildren(pattern).flatMap(boundNames)
    default:
      return []
  }
}

function namesUnder(pattern: SyntaxNode, field: string): string[] {
  const bound = pattern.childForFieldName(field)
  return bound === null ? [] : boundNames(bound)
}
