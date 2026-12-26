import {
  compareCodeUnit,
  DEFAULT_EXPORT_NAME,
  EXPORT_ASSIGNMENT_NAME,
  isRelativeSpecifier,
  readStaticString,
  splitAliasedImportName,
} from "@aburi/core"
import type { ImportEdge, ParseError, Reexport } from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { assignsVariable } from "./assigned-names"
import {
  findChild,
  firstNonCommentChild,
  isExportAssignment,
  throughParentheses,
} from "./ast-helpers"
import { detachedExportLocal, isDefaultExportStatement, moduleExportName } from "./export-evidence"
import { maskedImportSpecifier, masksImportTypes } from "./import-type-reparse"
import { bindingOf, isModuleBinding } from "./name-binding"

export interface ImportExtraction {
  edges: ImportEdge[]
  errors: ParseError[]
}

export function extractImports(tree: Tree, _source: string): ImportExtraction {
  const edges: ImportEdge[] = []
  const errors: ParseError[] = []
  const root = tree.rootNode
  if (root === null) return { edges, errors }

  const imports: ImportEdge[] = []
  const exportedLocals: ExportedLocals = { values: new Map(), types: new Map() }
  const boundLoads = new Set<number>()
  const exportEdge = (edge: ImportEdge): void => {
    // An exported declaration exports each name it binds under that name.
    for (const local of boundLocals(edge)) addExportedLocal(exportedLocals.values, local, local)
  }
  const variables: { readonly statement: Node; readonly exported: boolean }[] = []
  for (const child of root.namedChildren) {
    if (child === null) continue
    if (child.type === "import_statement") {
      for (const edge of readImportStatement(child, errors)) imports.push(edge)
    } else if (child.type === "lexical_declaration" || child.type === "variable_declaration") {
      variables.push({ statement: child, exported: false })
    } else if (child.type === "export_statement") {
      const declaration = child.childForFieldName("declaration")
      if (
        declaration?.type === "lexical_declaration" ||
        declaration?.type === "variable_declaration"
      ) {
        variables.push({ statement: declaration, exported: true })
      }
      if (child.childForFieldName("source") === null) readLocalExports(child, exportedLocals)
      else {
        const edge = readReExport(child, errors)
        if (edge !== null) edges.push(edge)
      }
    }
  }
  for (const { statement, exported } of variables) {
    for (const edge of readLoadDeclaration(statement, boundLoads, errors)) {
      imports.push(edge)
      if (exported) exportEdge(edge)
    }
  }
  const modules = moduleObjectsOf(imports)
  for (const { statement, exported } of modules.size === 0 ? [] : variables) {
    for (const edge of readMemberDeclaration(statement, modules)) {
      imports.push(edge)
      if (exported) exportEdge(edge)
    }
  }
  for (const edge of imports) edges.push(withRepublished(edge, exportedLocals))

  // A module loaded at run time can be written anywhere in the tree, so scan the whole thing.
  walkForLoads(tree, boundLoads, edges, errors)

  edges.sort((a, b) => a.line - b.line || compareCodeUnit(a.source, b.source))
  errors.sort((a, b) => a.line - b.line || a.column - b.column)
  return { edges: dedupeEdges(edges), errors }
}

/** By local, the names the module exports it under; `types` holds those exported as a type alone. */
interface ExportedLocals {
  readonly values: Map<string, string[]>
  readonly types: Map<string, string[]>
}

function addExportedLocal(
  exportedLocals: Map<string, string[]>,
  local: string,
  exported: string,
): void {
  const names = exportedLocals.get(local)
  if (names === undefined) exportedLocals.set(local, [exported])
  else names.push(exported)
}

function boundLocals(edge: ImportEdge): string[] {
  if (edge.symbols === "*")
    return edge.namespaceBinding === undefined ? [] : [edge.namespaceBinding]
  return edge.symbols.map((raw) => splitAliasedImportName(raw).local)
}

function readLocalExports(node: Node, exportedLocals: ExportedLocals): void {
  const assignment = isExportAssignment(node)
  if (assignment || isDefaultExportStatement(node)) {
    const local = detachedExportLocal(node)
    if (local !== null) {
      const exported = assignment ? EXPORT_ASSIGNMENT_NAME : DEFAULT_EXPORT_NAME
      addExportedLocal(exportedLocals.values, local, exported)
    }
    return
  }
  const clause = findChild(node, "export_clause")
  if (clause === null) return
  const { values, types } = exportSpecifiers(node, clause)
  for (const [specifiers, locals] of [
    [values, exportedLocals.values],
    [types, exportedLocals.types],
  ] as const) {
    for (const { name, exported } of specifiers) {
      if (name.type === "identifier") addExportedLocal(locals, name.text, exported)
    }
  }
}

// Whichever clause exports it, what an import binds as a type is exported as one. Of an unmarked
// clause it is a re-export like any other too, which the reader of a type's name follows.
function withRepublished(edge: ImportEdge, { values, types }: ExportedLocals): ImportEdge {
  const erased = new Map([...values].filter(([local]) => edge.typeOnlyLocals?.includes(local)))
  return withReexports(edge, republished(edge, values), [
    ...republished(edge, erased),
    ...republished(edge, types),
  ])
}

function withReexports(
  edge: ImportEdge,
  reexports: readonly Reexport[],
  typeReexports: readonly Reexport[],
): ImportEdge {
  if (reexports.length === 0 && typeReexports.length === 0) return edge
  return {
    ...edge,
    ...(reexports.length === 0 ? {} : { reexports }),
    ...(typeReexports.length === 0 ? {} : { typeReexports }),
  }
}

/** What the module exports, of what the edge binds, through an export that names no source. */
function republished(
  edge: ImportEdge,
  exportedLocals: ReadonlyMap<string, readonly string[]>,
): Reexport[] {
  const reexports: Reexport[] = []
  const republish = (local: string, imported: string): void => {
    for (const exported of exportedLocals.get(local) ?? []) reexports.push({ imported, exported })
  }
  if (edge.symbols === "*") {
    if (edge.namespaceBinding !== undefined) republish(edge.namespaceBinding, "*")
  } else {
    for (const raw of edge.symbols) {
      const binding = splitAliasedImportName(raw)
      republish(binding.local, binding.imported)
    }
  }
  return reexports
}

function isTypeOnly(node: Node): boolean {
  return node.children.some(
    (child) => child !== null && (child.type === "type" || isTypeStarKeyword(child)),
  )
}

/**
 * The `type` of TypeScript 5.0's `export type * from` and `export type * as ns from`, which the
 * grammar has no rule for and parks in an ERROR between `export` and the rest of the statement.
 */
export function isTypeStarKeyword(node: Node): boolean {
  if (!node.isError || node.childCount !== 1 || node.child(0)?.type !== "type") return false
  const statement = node.parent
  if (statement?.type !== "export_statement" || statement.childForFieldName("source") === null) {
    return false
  }
  const next = node.nextSibling?.type
  return node.previousSibling?.type === "export" && (next === "*" || next === "namespace_export")
}

interface ExportSpecifier {
  readonly name: Node
  readonly exported: string
}

/** A statement's specifiers. One of `types` exports nothing a decorator or a call can name. */
export function exportSpecifiers(
  statement: Node,
  clause: Node,
): { readonly values: readonly ExportSpecifier[]; readonly types: readonly ExportSpecifier[] } {
  const values: ExportSpecifier[] = []
  const types: ExportSpecifier[] = []
  const typeOnly = isTypeOnly(statement)
  for (const spec of clause.namedChildren) {
    if (spec === null || spec.type !== "export_specifier") continue
    const name = spec.childForFieldName("name")
    if (name === null) continue
    const exported = specifierName(spec.childForFieldName("alias") ?? name)
    if (exported === null) continue
    const specifiers = typeOnly || isTypeOnly(spec) ? types : values
    specifiers.push({ name, exported })
  }
  return { values, types }
}

function specifierName(written: Node): string | null {
  return edgeName(moduleExportName(written))
}

// An edge writes a binding as `imported as local`, and a string can name an export that does not
// read back from that: an empty name, one a blank opens or ends, one that holds ` as `, and `*`,
// which an edge writes for the whole module.
function edgeName(name: string | null): string | null {
  if (name === null || name === "" || name === "*") return null
  return splitAliasedImportName(`${name} as local`).imported === name ? name : null
}

function readImportStatement(node: Node, errors: ParseError[]): ImportEdge[] {
  const requireClause = findChild(node, "import_require_clause")
  if (requireClause !== null) return readRequireClause(node, requireClause, errors)

  const source = readModuleSpecifier(node.childForFieldName("source"), "import", errors)
  if (source === null) return []
  const line = node.startPosition.row + 1
  const clause = node.childForFieldName("import_clause") ?? findChild(node, "import_clause")
  if (clause === null) {
    return [{ source, symbols: "*", line, dynamic: false }]
  }
  const { names, namespaceBinding, typeOnly } = readImportClauseParts(clause, isTypeOnly(node))
  const edges: ImportEdge[] = []
  if (names.length > 0) {
    const locals = names.map((raw) => splitAliasedImportName(raw).local)
    const edge: ImportEdge = { source, symbols: names, line, dynamic: false }
    edges.push(withTypeOnlyLocals(edge, locals, typeOnly))
  }
  if (namespaceBinding !== null) {
    const edge: ImportEdge = { source, symbols: "*", line, dynamic: false, namespaceBinding }
    edges.push(withTypeOnlyLocals(edge, [namespaceBinding], typeOnly))
  }
  if (edges.length === 0) edges.push({ source, symbols: "*", line, dynamic: false })
  return edges
}

function withTypeOnlyLocals(
  edge: ImportEdge,
  locals: readonly string[],
  typeOnly: ReadonlySet<string>,
): ImportEdge {
  const typeOnlyLocals = locals.filter((local) => typeOnly.has(local))
  return typeOnlyLocals.length === 0 ? edge : { ...edge, typeOnlyLocals }
}

function readRequireClause(statement: Node, clause: Node, errors: ParseError[]): ImportEdge[] {
  if (clause.hasError) return []
  const source = readModuleSpecifier(findChild(clause, "string"), "import", errors)
  if (source === null) return []
  const line = statement.startPosition.row + 1
  const binding = findChild(clause, "identifier")
  if (binding === null) return [{ source, symbols: "*", line, dynamic: false }]
  const edge: ImportEdge = {
    source,
    symbols: "*",
    line,
    dynamic: false,
    namespaceBinding: binding.text,
  }
  return [isTypeOnly(statement) ? { ...edge, typeOnlyLocals: [binding.text] } : edge]
}

interface Declarator {
  readonly binding: Node
  readonly value: Node
}

function declaratorsOf(statement: Node): Declarator[] {
  return statement.namedChildren.flatMap((declarator) => {
    if (declarator?.type !== "variable_declarator") return []
    const binding = declarator.childForFieldName("name")
    const value = declarator.childForFieldName("value")
    return binding === null || value === null ? [] : [{ binding, value }]
  })
}

/**
 * The edges of a top-level `const`, `let` or `var` whose initializer is a `require()` or an awaited
 * `import()`, or a property read straight off one: an import, binding the names one would.
 */
function readLoadDeclaration(
  statement: Node,
  boundLoads: Set<number>,
  errors: ParseError[],
): ImportEdge[] {
  const edges: ImportEdge[] = []
  const line = statement.startPosition.row + 1
  for (const { binding, value } of declaratorsOf(statement)) {
    const read = readOff(value, loadedModule)
    if (read === null) continue
    boundLoads.add(read.module.call.id)
    const source = readModuleSpecifier(read.module.specifier, read.module.site, errors)
    if (source === null) continue
    edges.push({ source, line, dynamic: false, ...moduleBindings(binding, read.property) })
  }
  return edges
}

/**
 * The edges of a top-level `const`, `let` or `var` that takes members of a module object the file
 * imports: `const { Pool } = pg` binds what `import { Pool } from "pg"` does.
 */
function readMemberDeclaration(
  statement: Node,
  modules: ReadonlyMap<string, string>,
): ImportEdge[] {
  const edges: ImportEdge[] = []
  const line = statement.startPosition.row + 1
  const fixed = statement.childForFieldName("kind")?.type === "const"
  for (const { binding, value } of declaratorsOf(statement)) {
    const read = readOff(value, (object) =>
      object.type === "identifier" ? (modules.get(object.text) ?? null) : null,
    )
    if (read === null) continue
    const { symbols } = moduleBindings(binding, read.property)
    // A `let` or a `var` assigned again holds whatever it was assigned.
    const members = (symbols === "*" ? [] : symbols).filter(
      (raw) => fixed || !assignsVariable(statement, splitAliasedImportName(raw).local),
    )
    if (members.length > 0) {
      edges.push({ source: read.module, line, dynamic: false, symbols: members })
    }
  }
  return edges
}

/**
 * The module each name binds the object of. A package's default export stands for its module: it is
 * what a CommonJS package assigns `module.exports`. A workspace module's is whatever it exports.
 */
function moduleObjectsOf(imports: readonly ImportEdge[]): ReadonlyMap<string, string> {
  const modules = new Map<string, string>()
  for (const { source, symbols, namespaceBinding, typeOnlyLocals = [] } of imports) {
    const local =
      symbols === "*"
        ? namespaceBinding
        : isRelativeSpecifier(source)
          ? undefined
          : symbols
              .map(splitAliasedImportName)
              .find(({ imported }) => imported === DEFAULT_EXPORT_NAME)?.local
    if (local !== undefined && !typeOnlyLocals.includes(local)) modules.set(local, source)
  }
  return modules
}

/** The module `value` is the object of, or reads `property` straight off the object of. */
function readOff<T>(
  value: Node,
  moduleOf: (object: Node) => T | null,
): { readonly module: T; readonly property: string | null } | null {
  const whole = moduleOf(value)
  if (whole !== null) return { module: whole, property: null }
  const object = value.childForFieldName("object")
  const module = object === null ? null : moduleOf(throughParentheses(object))
  const property = module === null ? null : propertyRead(value)
  return module === null || property === null ? null : { module, property }
}

interface LoadedModule {
  readonly call: Node
  readonly specifier: Node
  readonly site: ImportSite
}

function loadedModule(value: Node): LoadedModule | null {
  const required = requireSpecifier(value)
  if (required !== null) return { call: value, specifier: required, site: "require" }
  const call = value.type === "await_expression" ? firstNonCommentChild(value) : null
  const imported = call === null ? null : importCallSpecifier(call)
  return call === null || imported === null
    ? null
    : { call, specifier: imported, site: "dynamic import" }
}

function importCallSpecifier(call: Node): Node | null {
  if (call.type !== "call_expression") return null
  if (call.childForFieldName("function")?.type !== "import") return null
  const args = call.childForFieldName("arguments")
  return args === null ? null : firstNonCommentChild(args)
}

function propertyRead(access: Node): string | null {
  if (access.type === "member_expression") {
    const property = access.childForFieldName("property")
    return property?.type === "property_identifier" ? property.text : null
  }
  if (access.type !== "subscript_expression") return null
  const index = access.childForFieldName("index")
  return index === null ? null : edgeName(readStaticString(index))
}

/**
 * The argument of a call of the bare `require` given exactly one, read past comments. A `require`
 * the module binds itself is `createRequire`'s, and one a function binds is its own.
 */
export function requireSpecifier(call: Node): Node | null {
  if (call.type !== "call_expression") return null
  const callee = call.childForFieldName("function")
  if (callee?.type !== "identifier" || callee.text !== "require") return null
  const binding = bindingOf(callee, callee.text)
  if (binding !== null && !isModuleBinding(binding)) return null
  const args = call.childForFieldName("arguments")
  if (args?.type !== "arguments") return null
  const values = args.namedChildren.filter((arg) => arg !== null && arg.type !== "comment")
  return values.length === 1 ? (values[0] ?? null) : null
}

/**
 * What the declaration binds: the module object under a name, as `import x = require()` binds it;
 * the names a destructuring or a property read takes from it, as named imports; or nothing a later
 * call could reach, as a side-effect import.
 */
function moduleBindings(
  binding: Node,
  property: string | null,
): Pick<ImportEdge, "symbols" | "namespaceBinding"> {
  if (binding.type === "identifier") {
    if (property === null) return { symbols: "*", namespaceBinding: binding.text }
    return { symbols: [importedAs(property, binding.text)] }
  }
  if (property !== null || binding.type !== "object_pattern") return { symbols: "*" }
  const names = destructuredNames(binding)
  return { symbols: names.length > 0 ? names : "*" }
}

function destructuredNames(pattern: Node): string[] {
  const names: string[] = []
  for (const entry of pattern.namedChildren) {
    if (entry === null) continue
    if (entry.type === "shorthand_property_identifier_pattern") names.push(entry.text)
    else if (entry.type === "object_assignment_pattern") {
      const left = entry.childForFieldName("left")
      if (left?.type === "shorthand_property_identifier_pattern") names.push(left.text)
    } else if (entry.type === "pair_pattern") {
      const name = destructuredPair(entry)
      if (name !== null) names.push(name)
    }
  }
  return names
}

function destructuredPair(pair: Node): string | null {
  const key = pair.childForFieldName("key")
  const imported =
    key === null
      ? null
      : key.type === "property_identifier"
        ? key.text
        : edgeName(readStaticString(key))
  if (imported === null) return null
  let local = pair.childForFieldName("value")
  if (local?.type === "assignment_pattern") local = local.childForFieldName("left")
  return local?.type === "identifier" ? importedAs(imported, local.text) : null
}

function importedAs(imported: string, local: string): string {
  return imported === local ? imported : `${imported} as ${local}`
}

function readImportClauseParts(
  clause: Node,
  typeOnlyStatement: boolean,
): {
  names: string[]
  namespaceBinding: string | null
  typeOnly: ReadonlySet<string>
} {
  const names: string[] = []
  let namespaceBinding: string | null = null
  const typeOnly = new Set<string>()
  const markIfTypeOnly = (local: string, typeOnlySpecifier = false): void => {
    if (typeOnlyStatement || typeOnlySpecifier) typeOnly.add(local)
  }
  for (const child of clause.namedChildren) {
    if (child === null) continue
    switch (child.type) {
      case "namespace_import": {
        const alias = findChild(child, "identifier")
        if (alias !== null) {
          namespaceBinding = alias.text
          markIfTypeOnly(alias.text)
        }
        break
      }
      case "identifier":
        names.push(`${DEFAULT_EXPORT_NAME} as ${child.text}`)
        markIfTypeOnly(child.text)
        break
      case "named_imports":
        for (const spec of child.namedChildren) {
          if (spec === null || spec.type !== "import_specifier") continue
          const name = spec.childForFieldName("name")
          const imported = name === null ? null : specifierName(name)
          const local = spec.childForFieldName("alias") ?? name
          if (imported === null || local?.type !== "identifier") continue
          names.push(importedAs(imported, local.text))
          markIfTypeOnly(local.text, isTypeOnly(spec))
        }
        break
    }
  }
  return { names, namespaceBinding, typeOnly }
}

function readReExport(node: Node, errors: ParseError[]): ImportEdge | null {
  const source = readModuleSpecifier(node.childForFieldName("source"), "re-export", errors)
  if (source === null) return null
  const line = node.startPosition.row + 1

  const namespaceExport = findChild(node, "namespace_export")
  if (namespaceExport !== null) {
    const name = firstNonCommentChild(namespaceExport)
    const exported = name === null ? null : specifierName(name)
    const edge: ImportEdge = { source, symbols: "*", line, dynamic: false }
    if (exported === null) return edge
    const whole = [{ imported: "*", exported }]
    return isTypeOnly(node) ? withReexports(edge, [], whole) : withReexports(edge, whole, [])
  }

  const clauseNode = findChild(node, "export_clause")
  if (clauseNode === null) {
    const edge: ImportEdge = { source, symbols: "*", line, dynamic: false }
    return isTypeOnly(node) ? { ...edge, typeReexportsAll: true } : { ...edge, reexportsAll: true }
  }
  const names: string[] = []
  for (const spec of clauseNode.namedChildren) {
    if (spec === null || spec.type !== "export_specifier") continue
    const name = spec.childForFieldName("name")
    const imported = name === null ? null : specifierName(name)
    if (imported !== null) names.push(imported)
  }
  const { values, types } = exportSpecifiers(node, clauseNode)
  const edge: ImportEdge = { source, symbols: names.length > 0 ? names : "*", line, dynamic: false }
  return withReexports(edge, reexportsFrom(values), reexportsFrom(types))
}

function reexportsFrom(specifiers: readonly ExportSpecifier[]): Reexport[] {
  return specifiers.flatMap(({ name, exported }) => {
    const imported = specifierName(name)
    return imported === null ? [] : [{ imported, exported }]
  })
}

// An `import()` or a `require()` no top-level declaration binds, which binds no name of the module.
// The grammar finds the nodes itself: a walk would build a node object for every node in the file.
function walkForLoads(
  tree: Tree,
  boundLoads: ReadonlySet<number>,
  edges: ImportEdge[],
  errors: ParseError[],
): void {
  // Identifiers are most of a file's nodes, and only a tree whose import() types were masked has
  // one to read.
  const types = masksImportTypes(tree) ? ["call_expression", "identifier"] : ["call_expression"]
  for (const node of tree.rootNode.descendantsOfType(types)) {
    if (node === null) continue
    const masked = node.type === "identifier" ? maskedImportSpecifier(node) : undefined
    if (masked !== undefined) {
      edges.push({ source: masked, symbols: "*", line: node.startPosition.row + 1, dynamic: true })
    }
    if (node.type !== "call_expression" || boundLoads.has(node.id)) continue
    const callee = node.childForFieldName("function")
    if (callee?.type === "identifier") {
      const required = requireSpecifier(node)
      const source = required === null ? null : readModuleSpecifier(required, "require", errors)
      if (source !== null) {
        edges.push({ source, symbols: "*", line: node.startPosition.row + 1, dynamic: false })
      }
      continue
    }
    const specifier = readModuleSpecifier(importCallSpecifier(node), "dynamic import", errors)
    if (specifier === null) continue
    edges.push({ source: specifier, symbols: "*", line: node.startPosition.row + 1, dynamic: true })
  }
}

function readModuleSpecifier(
  node: Node | null,
  site: ImportSite,
  errors: ParseError[],
): string | null {
  if (node === null) return null
  const specifier = readStaticString(node)
  if (specifier === null) return null
  if (specifier.length > 0) return specifier
  errors.push({
    message: `empty module specifier: this ${site} names no module — write one, or remove the ${site}`,
    line: node.startPosition.row + 1,
    column: node.startPosition.column + 1,
    recoverable: true,
  })
  return null
}

type ImportSite = "import" | "re-export" | "dynamic import" | "require"

function dedupeEdges(edges: readonly ImportEdge[]): ImportEdge[] {
  const seen = new Set<string>()
  const out: ImportEdge[] = []
  for (const edge of edges) {
    const symbolsKey =
      edge.symbols === "*" ? '"*"' : JSON.stringify([...edge.symbols].sort(compareCodeUnit))
    const reexportsKey = JSON.stringify(edge.reexports ?? [])
    const typeReexportsKey = JSON.stringify(edge.typeReexports ?? [])
    const typeOnlyKey = JSON.stringify(edge.typeOnlyLocals ?? [])
    const key = `${edge.line}\t${edge.source}\t${edge.dynamic}\t${symbolsKey}\t${edge.namespaceBinding ?? ""}\t${reexportsKey}\t${edge.reexportsAll === true}\t${typeReexportsKey}\t${edge.typeReexportsAll === true}\t${typeOnlyKey}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(edge)
  }
  return out
}
