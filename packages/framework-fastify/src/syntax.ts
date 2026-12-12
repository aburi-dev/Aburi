import {
  asSyntaxNode,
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

const FUNCTION_TYPES: ReadonlySet<string> = new Set(["arrow_function", "function_expression"])

export function isInlineFunction(node: SyntaxNode): boolean {
  return FUNCTION_TYPES.has(unwrapValue(node).type)
}

/** An object literal's entries by key; `complete` is false where a spread or a computed key may add more. */
export interface ObjectEntries {
  readonly entries: ReadonlyMap<string, SyntaxNode>
  readonly complete: boolean
}

export function objectEntries(node: SyntaxNode): ObjectEntries | null {
  const object = unwrapValue(node)
  if (object.type !== "object") return null
  const entries = new Map<string, SyntaxNode>()
  let complete = true
  for (const entry of writtenChildren(object)) {
    const read = entryOf(entry)
    if (read === null) {
      complete = false
      continue
    }
    entries.set(read.key, read.value)
  }
  return { entries, complete }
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

/** The call a statement makes, read through `await` and the wrappers a value is read through. */
export function statementCall(statement: SyntaxNode): SyntaxNode | null {
  const expression =
    statement.type === "expression_statement" ? writtenChildren(statement)[0] : statement
  if (expression === undefined) return null
  let value = unwrapValue(expression)
  if (value.type === "await_expression") {
    const [awaited] = writtenChildren(value)
    if (awaited === undefined) return null
    value = unwrapValue(awaited)
  }
  return value.type === "call_expression" ? value : null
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

export function parentOf(node: SyntaxNode): SyntaxNode | null {
  return "parent" in node ? asSyntaxNode(node.parent) : null
}

export function programOf(node: SyntaxNode): SyntaxNode | null {
  let cursor: SyntaxNode | null = node
  while (cursor !== null && cursor.type !== "program") cursor = parentOf(cursor)
  return cursor
}
