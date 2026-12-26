import {
  EXPORT_ASSIGNMENT_DERIVED_BY,
  EXPORT_CLAUSE_DERIVED_BY_PREFIX,
  EXPORT_DEFAULT_DERIVED_BY,
  EXPORT_KEYWORD_DERIVED_BY,
} from "@aburi/types"
import { DEFAULT_EXPORT_NAME, EXPORT_ASSIGNMENT_NAME } from "./import-edge"
import { decodeStringLiteral } from "./string-literal"
import { type SyntaxNode, writtenChildren } from "./syntax-node"

export interface ExportEvidence {
  readonly name: string
  readonly derivedBy: readonly string[]
}

// `export-keyword` gives the whole qname: a namespace member is exported from its namespace, not the
// module, so `N.GET` neither reads as the module's `GET` nor stops being the Symbol's own name for the
// api fingerprint.
export function exportNames(symbol: ExportEvidence): string[] {
  const names = new Set<string>()
  for (const token of symbol.derivedBy) {
    if (token === EXPORT_KEYWORD_DERIVED_BY) names.add(symbol.name)
    else if (token === EXPORT_DEFAULT_DERIVED_BY) names.add(DEFAULT_EXPORT_NAME)
    else if (token === EXPORT_ASSIGNMENT_DERIVED_BY) names.add(EXPORT_ASSIGNMENT_NAME)
    else if (token.startsWith(EXPORT_CLAUSE_DERIVED_BY_PREFIX)) {
      names.add(token.slice(EXPORT_CLAUSE_DERIVED_BY_PREFIX.length))
    }
  }
  return [...names]
}

/**
 * What a CommonJS path reads off the module's own exports, `parse` for `exports.parse` and
 * `module.exports.parse`, empty for `exports` and `module.exports`; null for any other path.
 */
export function pathWithinExports(path: readonly string[]): readonly string[] | null {
  if (path[0] === "exports") return path.slice(1)
  return path[0] === "module" && path[1] === "exports" ? path.slice(2) : null
}

/**
 * The names each top-level binding of a module is exported under at run time: by the `export`
 * keyword on its declaration (`default` for `export default`), by `export default` of a name, or
 * by an export clause with no source (`export { local as name }`). A binding a destructuring
 * declares is left out, as is what a type-only export names.
 */
export function moduleExportNames(program: SyntaxNode): ReadonlyMap<string, readonly string[]> {
  const exported = new Map<string, string[]>()
  const add = (local: string, name: string): void => {
    const names = exported.get(local) ?? []
    // An overloaded function declares its name once for each signature.
    if (!names.includes(name)) exported.set(local, [...names, name])
  }
  for (const statement of writtenChildren(program)) {
    if (statement.type !== "export_statement" || statement.childForFieldName("source") !== null) {
      continue
    }
    if (hasToken(statement, "type")) continue
    const isDefault = hasToken(statement, "default")
    const declaration = statement.childForFieldName("declaration")
    if (declaration !== null && !TYPE_DECLARATIONS.has(declaration.type)) {
      for (const local of declaredNames(declaration)) {
        add(local, isDefault ? DEFAULT_EXPORT_NAME : local)
      }
    }
    const value = isDefault ? statement.childForFieldName("value") : null
    if (value?.type === "identifier") add(value.text, DEFAULT_EXPORT_NAME)
    const clause = writtenChildren(statement).find((child) => child.type === "export_clause")
    for (const specifier of writtenChildren(clause ?? null)) {
      const local = specifier.childForFieldName("name")
      if (local === null || hasToken(specifier, "type")) continue
      const alias = specifier.childForFieldName("alias")
      const name = alias === null ? local.text : exportedName(alias)
      if (name !== null) add(local.text, name)
    }
  }
  return exported
}

const TYPE_DECLARATIONS: ReadonlySet<string> = new Set([
  "interface_declaration",
  "type_alias_declaration",
])

function hasToken(node: SyntaxNode, token: string): boolean {
  return node.children.some((child) => child?.type === token)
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

// `export { local as "a name" }` exports a string the module's importers spell as written.
function exportedName(alias: SyntaxNode): string | null {
  if (alias.type !== "string") return alias.text
  const { value, whole } = decodeStringLiteral(alias)
  return whole ? value : null
}
