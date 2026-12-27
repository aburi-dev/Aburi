import { readStaticString, splitAliasedImportName } from "@aburi/core"
import { parentOf } from "@aburi/tree-sitter-support"
import type { ImportBinding, ImportEdge } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { firstNonCommentChild, throughParentheses } from "./ast-helpers"
import { bindingOf, isModuleBinding } from "./name-binding"
import { collectPatternBindings } from "./pattern-bindings"

/** The module `value` is the object of, or reads `property` straight off the object of. */
export function readOff<T>(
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

/**
 * What the declarator gives `local` of a module it loads: the export, or the property read straight
 * off the module, and `null` for the module bound whole.
 */
export function loadBinding(
  declarator: Node,
  local: string,
): { readonly module: string; readonly exported: string | null } | null {
  const load = loadInto(declarator)
  if (load === null) return null
  const bound = load.names.find((name) => name.local === local)
  return { module: load.module, exported: bound?.imported ?? null }
}

/**
 * The names a declarator binds as an import does, its value being a module it loads. A name given a
 * type or a default is left out: an import has neither, and the declaration alone says it.
 */
export function localsLoadedInto(declarator: Node): ReadonlySet<string> {
  const pattern = declarator.childForFieldName("name")
  const load = declarator.childForFieldName("type") === null ? loadInto(declarator) : null
  if (pattern === null || load === null) return NO_NAMES
  const locals = new Set(load.names.map((name) => name.local))
  if (load.whole !== undefined) locals.add(load.whole)
  for (const bound of collectPatternBindings(pattern, "skip")) {
    if (DEFAULTED.has(parentOf(bound)?.type ?? "")) locals.delete(bound.text)
  }
  return locals
}

const NO_NAMES: ReadonlySet<string> = new Set()

/** Whether a declaration of the module's own binds what it loads, which an import edge then says. */
export function isBoundAsImport(declarator: Node): boolean {
  const statement = parentOf(declarator)
  const holder = statement === null ? null : parentOf(statement)
  return holder?.type === "program" && localsLoadedInto(declarator).size > 0
}

interface Load {
  readonly module: string
  readonly names: readonly ImportBinding[]
  /** The name the module is bound to whole. */
  readonly whole: string | undefined
}

function loadInto(declarator: Node): Load | null {
  const pattern = declarator.childForFieldName("name")
  const value = declarator.childForFieldName("value")
  const read = value === null ? null : readOff(value, loadedModule)
  const module = read === null ? null : readStaticString(read.module.specifier)
  if (pattern === null || read === null || module === null || module === "") return null
  const { symbols, namespaceBinding } = moduleBindings(pattern, read.property)
  const names = symbols === "*" ? [] : symbols.map(splitAliasedImportName)
  return { module, names, whole: namespaceBinding }
}

const DEFAULTED: ReadonlySet<string> = new Set(["assignment_pattern", "object_assignment_pattern"])

interface LoadedModule {
  readonly call: Node
  readonly specifier: Node
  readonly site: "dynamic import" | "require"
}

export function loadedModule(value: Node): LoadedModule | null {
  const required = requireSpecifier(value)
  if (required !== null) return { call: value, specifier: required, site: "require" }
  const call = value.type === "await_expression" ? firstNonCommentChild(value) : null
  const imported = call === null ? null : importCallSpecifier(call)
  return call === null || imported === null
    ? null
    : { call, specifier: imported, site: "dynamic import" }
}

export function importCallSpecifier(call: Node): Node | null {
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
export function moduleBindings(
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

export function importedAs(imported: string, local: string): string {
  return imported === local ? imported : `${imported} as ${local}`
}

// An edge writes a binding as `imported as local`, and a string can name an export that does not
// read back from that: an empty name, one a blank opens or ends, one that holds ` as `, and `*`,
// which an edge writes for the whole module.
export function edgeName(name: string | null): string | null {
  if (name === null || name === "" || name === "*") return null
  return splitAliasedImportName(`${name} as local`).imported === name ? name : null
}
