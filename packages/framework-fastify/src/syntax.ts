import {
  decodeEscapeSequence,
  decodeStringLiteral,
  readStaticString,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"

/** What a call is handed, as written. A tagged template hands over no argument list. */
export function argumentsOf(call: SyntaxNode): SyntaxNode[] {
  const list = call.childForFieldName("arguments")
  return list?.type === "arguments" ? writtenChildren(list) : []
}

/** A string the source spells whole, or `<computed>` for a value decided at run time. */
export function staticValue(node: SyntaxNode): string {
  return readStaticString(unwrapValue(node)) ?? COMPUTED_TARGET_SEGMENT
}

/**
 * A path as the source spells it, put together from literals, templates and `+`, each name read
 * through `stringOf`, with `<computed>` for each part decided at run time.
 */
export function spelledPath(
  node: SyntaxNode,
  stringOf: (name: string) => string | undefined,
): string {
  const unread = [node]
  let spelled = ""
  for (let written = unread.pop(); written !== undefined; written = unread.pop()) {
    const part = unwrapValue(written)
    const parts = stringParts(part)
    if (parts === null) spelled += stringPart(part, stringOf)
    else unread.push(...parts.toReversed())
  }
  return spelled
}

function stringParts(value: SyntaxNode): SyntaxNode[] | null {
  if (value.type === "template_string" || value.type === "template_substitution") {
    return writtenChildren(value)
  }
  const joins =
    value.type === "binary_expression" && value.childForFieldName("operator")?.type === "+"
  return joins ? writtenChildren(value) : null
}

function stringPart(part: SyntaxNode, stringOf: (name: string) => string | undefined): string {
  switch (part.type) {
    case "string_fragment":
      return part.text
    case "escape_sequence":
      return decodeEscapeSequence(part.text)
    case "identifier":
    case "shorthand_property_identifier":
      return stringOf(part.text) ?? COMPUTED_TARGET_SEGMENT
    default:
      return readStaticString(part) ?? COMPUTED_TARGET_SEGMENT
  }
}

const FUNCTION_TYPES: ReadonlySet<string> = new Set(["arrow_function", "function_expression"])

export function isInlineFunction(node: SyntaxNode): boolean {
  return FUNCTION_TYPES.has(unwrapValue(node).type)
}

export function isVariableDeclaration(statement: SyntaxNode): boolean {
  return statement.type === "lexical_declaration" || statement.type === "variable_declaration"
}

/** The names a declaration binds alone, a destructuring pattern's left out. */
export function declaredNames(declaration: SyntaxNode): string[] {
  return declaration.namedChildren.flatMap((declarator) => {
    const name =
      declarator?.type === "variable_declarator" ? declarator.childForFieldName("name") : null
    return name?.type === "identifier" ? [name.text] : []
  })
}

/** An object literal's entries by key, and the spreads and computed keys that may add more. */
export interface ObjectEntries {
  readonly entries: ReadonlyMap<string, SyntaxNode>
  readonly unread: readonly SyntaxNode[]
}

export function objectEntries(node: SyntaxNode): ObjectEntries | null {
  const object = unwrapValue(node)
  if (object.type !== "object") return null
  const entries = new Map<string, SyntaxNode>()
  const unread: SyntaxNode[] = []
  for (const entry of writtenChildren(object)) {
    const read = entryOf(entry)
    if (read === null) unread.push(entry)
    else entries.set(read.key, read.value)
  }
  return { entries, unread }
}

function entryOf(entry: SyntaxNode): { key: string; value: SyntaxNode } | null {
  if (entry.type === "shorthand_property_identifier") return { key: entry.text, value: entry }
  if (entry.type === "method_definition") {
    const key = entry.childForFieldName("name")
    return key === null ? null : keyed(key, entry)
  }
  if (entry.type !== "pair") return null
  const key = entry.childForFieldName("key")
  const value = entry.childForFieldName("value")
  return key === null || value === null ? null : keyed(key, value)
}

function keyed(key: SyntaxNode, value: SyntaxNode): { key: string; value: SyntaxNode } | null {
  if (key.type === "property_identifier") return { key: key.text, value }
  if (key.type !== "string") return null
  const { value: text, whole } = decodeStringLiteral(key)
  return whole ? { key: text, value } : null
}

/** Fastify takes a hook as one function or an array of them, flattened here as it flattens them. */
export function flattened(node: SyntaxNode): SyntaxNode[] {
  const value = unwrapValue(node)
  return value.type === "array" ? writtenChildren(value).flatMap(flattened) : [value]
}

/** The statements a function runs, a concise arrow's expression being its one. */
export function bodyStatements(fn: SyntaxNode): SyntaxNode[] {
  const body = fn.childForFieldName("body")
  if (body === null) return []
  return body.type === "statement_block" ? writtenChildren(body) : [body]
}

export interface FirstParameter {
  readonly name: string
  /** The type annotation as written, less its colon; null where none is written. */
  readonly type: string | null
}

export function firstParameter(fn: SyntaxNode): FirstParameter | null {
  const bare = fn.childForFieldName("parameter")
  if (bare !== null) return bare.type === "identifier" ? { name: bare.text, type: null } : null
  const [first] = writtenChildren(fn.childForFieldName("parameters"))
  if (first === undefined) return null
  const pattern = first.childForFieldName("pattern") ?? first
  if (pattern.type !== "identifier") return null
  const [type] = writtenChildren(first.childForFieldName("type"))
  return { name: pattern.text, type: type?.text ?? null }
}

/** Each item whose key no earlier one has. */
export function uniqueBy<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = keyOf(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
