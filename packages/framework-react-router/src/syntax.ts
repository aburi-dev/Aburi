import {
  asSyntaxNode,
  readStaticString,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"

/** What a call is handed, as written. */
export function argumentsOf(call: SyntaxNode): SyntaxNode[] {
  const list = call.childForFieldName("arguments")
  return list?.type === "arguments" ? writtenChildren(list) : []
}

/** A value read past `as`, `satisfies`, `!`, parentheses and `await`. */
export function writtenValue(node: SyntaxNode): SyntaxNode {
  let cursor = unwrapValue(node)
  while (cursor.type === "await_expression") {
    const [awaited] = writtenChildren(cursor)
    if (awaited === undefined) return cursor
    cursor = unwrapValue(awaited)
  }
  return cursor
}

/** A string the source spells whole, read through `writtenValue`. */
export function staticString(node: SyntaxNode): string | null {
  return readStaticString(writtenValue(node))
}

/** `null` and `undefined` as written, which say a value is absent. */
export function isAbsent(node: SyntaxNode): boolean {
  const value = writtenValue(node)
  return value.type === "null" || value.type === "undefined" || value.text === "undefined"
}

/** An object literal's entries by key; `complete` is false where a spread or a computed key may add more. */
export interface ObjectEntries {
  readonly entries: ReadonlyMap<string, SyntaxNode>
  readonly complete: boolean
}

export function objectEntries(node: SyntaxNode): ObjectEntries | null {
  const object = writtenValue(node)
  if (object.type !== "object") return null
  const entries = new Map<string, SyntaxNode>()
  let complete = true
  for (const entry of writtenChildren(object)) {
    const key = entry.type === "pair" ? entry.childForFieldName("key") : null
    const value = entry.type === "pair" ? entry.childForFieldName("value") : null
    const name = key === null ? null : keyName(key)
    if (name === null || value === null) {
      complete = false
      continue
    }
    entries.set(name, value)
  }
  return { entries, complete }
}

function keyName(key: SyntaxNode): string | null {
  if (key.type === "property_identifier") return key.text
  return readStaticString(key)
}

export function parentOf(node: SyntaxNode): SyntaxNode | null {
  return "parent" in node ? asSyntaxNode(node.parent) : null
}

export function programOf(node: SyntaxNode): SyntaxNode | null {
  let cursor: SyntaxNode | null = node
  while (cursor !== null && cursor.type !== "program") cursor = parentOf(cursor)
  return cursor
}

/** The value a top-level `const`, `let` or `var` named `name` is declared with. */
export function topLevelValue(program: SyntaxNode, name: string): SyntaxNode | null {
  for (const statement of writtenChildren(program)) {
    const declaration =
      statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
    if (declaration === null) continue
    if (declaration.type !== "lexical_declaration" && declaration.type !== "variable_declaration") {
      continue
    }
    for (const declarator of writtenChildren(declaration)) {
      if (declarator.type !== "variable_declarator") continue
      if (declarator.childForFieldName("name")?.text !== name) continue
      return declarator.childForFieldName("value")
    }
  }
  return null
}
