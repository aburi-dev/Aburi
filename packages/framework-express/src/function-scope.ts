import { type SyntaxNode, statementCall, writtenChildren } from "@aburi/core"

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
  if (BLOCKS.has(block.type)) return writtenChildren(block).flatMap(callsRunByStatement)
  const call = statementCall(block)
  return call === null ? [] : [call]
}

function callsRunByStatement(statement: SyntaxNode): SyntaxNode[] {
  return BLOCKS.has(statement.type) || STATEMENTS.has(statement.type) ? callsRunBy(statement) : []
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
  switch (statement.type) {
    case "export_statement": {
      const declaration = statement.childForFieldName("declaration")
      return declaration === null ? [] : namesDeclaredBy(declaration)
    }
    case "lexical_declaration":
    case "variable_declaration":
      return writtenChildren(statement).flatMap((declarator) => namesUnder(declarator, "name"))
    case "function_declaration":
    case "generator_function_declaration":
    case "class_declaration": {
      const name = statement.childForFieldName("name")
      return name === null ? [] : [name.text]
    }
    default:
      break
  }
  if (!BLOCKS.has(statement.type)) return []
  const loops =
    statement.type === "for_in_statement" && statement.childForFieldName("kind") !== null
  return [
    ...(loops ? namesUnder(statement, "left") : []),
    ...(statement.type === "catch_clause" ? namesUnder(statement, "parameter") : []),
    ...writtenChildren(statement).flatMap(namesDeclaredBy),
  ]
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
