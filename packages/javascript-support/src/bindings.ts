import {
  declaratorValue,
  parentNode,
  type SyntaxNode,
  statementsRunBy,
  VALUE_WRAPPER_TYPES,
  writtenChildren,
} from "@aburi/core"

/** A name a statement of a module or of a function's body binds. */
export interface Binding {
  readonly name: string
  /** The declarator, or the declaration that is not a variable's. */
  readonly declaration: SyntaxNode
  /** What it is initialised with, read through its wrappers; null where nothing is, or no variable is declared. */
  readonly value: SyntaxNode | null
  /** Whether nothing may assign it another value. */
  readonly isConstant: boolean
}

/** What the statements of a module or a function's body bind, in the order they are written. */
export function bindingsIn(block: SyntaxNode): Binding[] {
  return writtenChildren(block).flatMap(bindingsOf)
}

/** What the blocks those statements hold bind: a condition's, a loop's, a `try`'s. */
export function bindingsNestedIn(block: SyntaxNode): Binding[] {
  return writtenChildren(block).flatMap(statementsRunBy).flatMap(bindingsOf)
}

function bindingsOf(statement: SyntaxNode): Binding[] {
  const declaration =
    statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
  if (declaration === null) return []
  if (!isVariableDeclaration(declaration)) {
    const name = declaration.childForFieldName("name")
    if (name === null || !NAMES.has(name.type)) return []
    return [{ name: name.text, declaration, value: null, isConstant: true }]
  }
  const isConstant = declaration.childForFieldName("kind")?.text === "const"
  return declaratorsOf(declaration).flatMap((declarator) => {
    const name = declarator.childForFieldName("name")
    if (name?.type !== "identifier") return []
    const value = declaratorValue(declaration, name.text)
    return [{ name: name.text, declaration: declarator, value, isConstant }]
  })
}

// A class is named by the grammar's identifier of a type.
const NAMES: ReadonlySet<string> = new Set(["identifier", "type_identifier"])

/** The declarator of `name` in the statement a Symbol of a variable is handed over with. */
export function declaratorOf(statement: SyntaxNode, name: string): SyntaxNode | null {
  const declaration =
    statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
  if (declaration === null || !isVariableDeclaration(declaration)) return null
  const named = (declarator: SyntaxNode) => declarator.childForFieldName("name")?.text === name
  return declaratorsOf(declaration).find(named) ?? null
}

/** The declarator a function initialises, for one the language plugin hands over without it. */
export function declaratorHolding(fn: SyntaxNode): SyntaxNode | null {
  let holder = parentNode(fn)
  while (holder !== null && VALUE_WRAPPER_TYPES.has(holder.type)) holder = parentNode(holder)
  return holder?.type === "variable_declarator" ? holder : null
}

function declaratorsOf(declaration: SyntaxNode): SyntaxNode[] {
  return writtenChildren(declaration).filter(({ type }) => type === "variable_declarator")
}

function isVariableDeclaration({ type }: SyntaxNode): boolean {
  return type === "lexical_declaration" || type === "variable_declaration"
}

const FUNCTIONS: ReadonlySet<string> = new Set([
  "function_declaration",
  "generator_function_declaration",
  "arrow_function",
  "function_expression",
])

export function bindsFunction({ declaration, value }: Binding): boolean {
  return FUNCTIONS.has((value ?? declaration).type)
}

/**
 * The type a declarator or a parameter is annotated with, less its type arguments and as one line;
 * null where it has none.
 */
export function annotatedType(declared: SyntaxNode | null): string | null {
  const [type] = writtenChildren(declared?.childForFieldName("type") ?? null)
  const named = type?.type === "generic_type" ? type.childForFieldName("name") : type
  return named === null || named === undefined ? null : named.text.replace(/\s+/g, "")
}
