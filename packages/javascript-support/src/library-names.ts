import {
  DEFAULT_EXPORT_NAME,
  isRelativeSpecifier,
  loadedModule,
  packageName,
  type SyntaxNode,
  splitAliasedImportName,
  unwrapValue,
} from "@aburi/core"
import type { FrameworkClassifyContext, ImportEdge } from "@aburi/types"

/** What a plugin reads of the packages of its framework. */
export interface Library<Role extends string> {
  /** By specifier and by exported name, the role the export plays. */
  readonly exports: ReadonlyMap<string, ReadonlyMap<string, Role>>
  /** The roles of types, which a type-only import binds as well as any. */
  readonly types: ReadonlySet<Role>
  /**
   * Whether a module's value is its default export and holds the others, as CommonJS modules'
   * are: `require("koa")` is the class `import Koa from "koa"` binds, and `Koa.Context` a type of it.
   */
  readonly exportsAssigned: boolean
  /** Whether a specifier is one of the framework's packages, whatever the scan reads of it. */
  readonly owns: (specifier: string) => boolean
}

/** The names a file's imports bind, by the roles they play in one library. */
export interface LibraryNames<Role extends string> {
  /** Whether the file imports any of the framework's packages. */
  readonly isImported: boolean
  /** The packages the file imports besides the framework's. */
  readonly otherPackages: ReadonlySet<string>
  /** Bound by an import of a package other than the framework's, so what they hold is that package's. */
  readonly fromOtherPackages: ReadonlySet<string>
  /** The role of a name, dotted through the namespace that holds it. */
  roleNamed(name: string): Role | null
  /** The role of what an expression names, or loads in place as `require("koa-router")` does. */
  roleOf(expression: SyntaxNode): Role | null
}

export function libraryNamesOf<Role extends string>(
  library: Library<Role>,
): (ctx: Pick<FrameworkClassifyContext, "imports">) => LibraryNames<Role> {
  const read = new WeakMap<readonly ImportEdge[], LibraryNames<Role>>()
  return ({ imports }) => {
    let names = read.get(imports)
    if (names === undefined) {
      names = readNames(imports, library)
      read.set(imports, names)
    }
    return names
  }
}

function readNames<Role extends string>(
  imports: readonly ImportEdge[],
  library: Library<Role>,
): LibraryNames<Role> {
  const roles = new Map<string, Role>()
  const otherPackages = new Set<string>()
  const fromOtherPackages = new Set<string>()
  for (const edge of imports) {
    if (edge.dynamic) continue
    const imported = isRelativeSpecifier(edge.source) ? null : packageName(edge.source)
    if (imported !== null && !library.owns(edge.source)) {
      otherPackages.add(imported)
      for (const local of localsOf(edge)) fromOtherPackages.add(local)
    }
    const exports = library.exports.get(edge.source)
    if (exports === undefined) continue
    const typeOnly = new Set(edge.typeOnlyLocals ?? [])
    for (const [name, exported, local] of namesBoundBy(edge, exports, library.exportsAssigned)) {
      const role = exports.get(exported)
      if (role !== undefined && (!typeOnly.has(local) || library.types.has(role))) {
        roles.set(name, role)
      }
    }
  }
  const roleNamed = (name: string) => roles.get(name) ?? null
  return {
    isImported: imports.some((edge) => library.owns(edge.source)),
    otherPackages,
    fromOtherPackages,
    roleNamed,
    roleOf: (expression) => {
      const name = dottedName(expression)
      if (name !== null) return roleNamed(name)
      const loaded = loadedModule(expression)
      if (loaded === null) return null
      const exported = loaded.name === "" ? DEFAULT_EXPORT_NAME : loaded.name
      return library.exports.get(loaded.module)?.get(exported) ?? null
    },
  }
}

/** Each name an edge reaches one of `exports` by, with the export and the local it starts from. */
function namesBoundBy(
  edge: ImportEdge,
  exports: ReadonlyMap<string, unknown>,
  exportsAssigned: boolean,
): (readonly [name: string, exported: string, local: string])[] {
  const heldBy = (holder: string) =>
    [...exports.keys()].map((exported) => [`${holder}.${exported}`, exported, holder] as const)
  const namespace = edge.namespaceBinding
  const whole =
    namespace === undefined
      ? []
      : exportsAssigned
        ? [[namespace, DEFAULT_EXPORT_NAME, namespace] as const, ...heldBy(namespace)]
        : heldBy(namespace)
  if (edge.symbols === "*") return whole
  const named = edge.symbols.map(splitAliasedImportName).flatMap(({ imported, local }) => {
    const bound = [local, imported, local] as const
    return exportsAssigned && imported === DEFAULT_EXPORT_NAME ? [bound, ...heldBy(local)] : [bound]
  })
  return [...whole, ...named]
}

function localsOf(edge: ImportEdge): string[] {
  const named =
    edge.symbols === "*" ? [] : edge.symbols.map((symbol) => splitAliasedImportName(symbol).local)
  return edge.namespaceBinding === undefined ? named : [...named, edge.namespaceBinding]
}

/** An identifier, or a member of one, as an import binds a namespace's member. */
export function dottedName(expression: SyntaxNode): string | null {
  const node = unwrapValue(expression)
  if (node.type === "identifier") return node.text
  if (node.type !== "member_expression") return null
  const object = node.childForFieldName("object")
  const property = node.childForFieldName("property")?.text
  if (object === null || unwrapValue(object).type !== "identifier" || property === undefined) {
    return null
  }
  return `${unwrapValue(object).text}.${property}`
}
