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

/**
 * An object literal's entries by key, a shorthand property under its name with the name as its
 * value; `complete` is false where a spread or a computed key may add more.
 */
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
    if (entry.type === "shorthand_property_identifier") {
      entries.set(entry.text, entry)
      continue
    }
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

/**
 * The names a module exports with no source: each declaration the `export` keyword writes, each
 * name of an export clause, and `default`.
 */
export function exportedNames(program: SyntaxNode): Set<string> {
  const names = new Set<string>()
  for (const statement of writtenChildren(program)) {
    if (statement.type !== "export_statement" || statement.childForFieldName("source") !== null) {
      continue
    }
    if (statement.children.some((child) => child?.type === "default")) names.add("default")
    const declaration = statement.childForFieldName("declaration")
    for (const declarator of declaration === null ? [] : declaredNames(declaration)) {
      names.add(declarator)
    }
    const clause = writtenChildren(statement).find((child) => child.type === "export_clause")
    for (const specifier of clause === undefined ? [] : writtenChildren(clause)) {
      const name = specifier.childForFieldName("alias") ?? specifier.childForFieldName("name")
      if (name !== null) names.add(name.text)
    }
  }
  return names
}

function declaredNames(declaration: SyntaxNode): string[] {
  if (declaration.type === "lexical_declaration" || declaration.type === "variable_declaration") {
    return writtenChildren(declaration).flatMap((declarator) => {
      const name = declarator.childForFieldName("name")
      return name?.type === "identifier" ? [name.text] : []
    })
  }
  const name = declaration.childForFieldName("name")
  return name === null ? [] : [name.text]
}

/** A name written where a value is: an identifier, or a shorthand property's. */
export function isNameReference(node: SyntaxNode): boolean {
  return node.type === "identifier" || node.type === "shorthand_property_identifier"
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
