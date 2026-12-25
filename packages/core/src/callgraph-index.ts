import {
  AMBIENT_DECLARATION_DERIVED_BY,
  ASSIGNED_MEMBER_DERIVED_BY,
  type Symbol as IRSymbol,
  type SymbolId,
  type SymbolKind,
} from "@aburi/types"
import { isDirectoryPackage, layoutOf, type ModuleLayouts, packageKey } from "./callgraph-specifier"
import { groupBy } from "./collections"
import { declaresKind } from "./declared-kinds"
import { exportNames, pathWithinExports } from "./export-names"

type Language = string
type FilePath = string
/** A file, or for a language whose packages are directories, its package (`packageKey`). */
type ModuleKey = string
type ComponentKey = string
type ByName = ReadonlyMap<string, readonly IRSymbol[]>

export interface SymbolTable {
  /** Every Symbol by id, dropped ones included. */
  allById: ReadonlyMap<SymbolId, IRSymbol>
  /**
   * What a call may resolve to, as `keptById` and the maps by name hold it too: the kept Symbols,
   * less a function or method written under `declare`.
   */
  keptSymbolIds: ReadonlySet<SymbolId>
  keptById: ReadonlyMap<SymbolId, IRSymbol>
  /** The module a file's declarations are read in: the file itself, or its package. */
  moduleOf(file: FilePath): ModuleKey
  topLevelByModule: ReadonlyMap<ModuleKey, ByName>
  /** Every top-level Symbol, dropped or kept, by module and name: what a type's name can bind. */
  declaredByModule: ReadonlyMap<ModuleKey, ByName>
  memberOwnersByModule: ReadonlyMap<ModuleKey, ReadonlySet<string>>
  /** Every Symbol, dropped or kept, by module and qualified name. */
  byQualifiedName: ReadonlyMap<ModuleKey, ByName>
  /**
   * By module, how many segments the deepest of its qualified names has. A long chain of calls is a
   * target of as many segments, which no search by its prefixes has to go through past this many.
   */
  nameDepthByModule: ReadonlyMap<ModuleKey, number>
  /**
   * By module, then by each name an export token gives — a declaration's own, an export clause's,
   * `default` and `export=` — what it exports under that name, dropped ones included: a top-level
   * declaration, or a value assigned to a member of `exports`.
   */
  exportsByModule: ReadonlyMap<ModuleKey, ReadonlyMap<string, readonly string[]>>
  filesByLanguage: ReadonlyMap<Language, ReadonlySet<FilePath>>
  /** `filesByLanguage` without the files of a package declared apart, which no path imports. */
  importableFilesByLanguage: ReadonlyMap<Language, ReadonlySet<FilePath>>
  /**
   * These two leave out what a file assigns to a member of its own `exports`, and the members under
   * it: `exports.parse` in another file names what that file exports.
   */
  byComponent: ReadonlyMap<Language, ReadonlyMap<ComponentKey, ByName>>
  byWorkspace: ReadonlyMap<Language, ByName>
}

export interface SymbolTableInput {
  symbols: readonly IRSymbol[]
  /** By language: the files the scan read that hold no Symbol, such as a barrel. */
  moduleFiles?: ReadonlyMap<Language, ReadonlySet<FilePath>>
  /** Which languages' packages are directories, whose files share one module. */
  layouts?: ModuleLayouts
  /** By file: the package it declares apart from its directory's. */
  separatePackages?: ReadonlyMap<FilePath, string>
}

export function buildSymbolTable(input: SymbolTableInput): SymbolTable {
  const { symbols } = input
  const separatePackages = input.separatePackages ?? NO_SEPARATE_PACKAGES
  const resolvable = symbols.filter(isResolvable)
  const byName = (group: readonly IRSymbol[]) => groupBy(group, (symbol) => symbol.name)
  const namedAcrossFiles = groupBy(withoutOwnExports(resolvable), (symbol) => symbol.language)
  const filesByLanguage = filesByLanguageOf(symbols, input.moduleFiles ?? new Map())
  const packages = packageKeysOf(filesByLanguage, input.layouts ?? new Map(), separatePackages)
  const moduleOf = (file: FilePath): ModuleKey => packages.get(file) ?? file
  const perModule = (group: readonly IRSymbol[]) =>
    groupBy(group, (symbol) => moduleOf(symbol.source.file))
  const topLevel = (group: readonly IRSymbol[]) =>
    perModule(group.filter((symbol) => !symbol.name.includes(".")))
  const declaredPerModule = topLevel(symbols)
  const exportingPerModule = perModule(
    symbols.filter((symbol) => !symbol.name.includes(".") || isAssignedMember(symbol)),
  )
  return {
    allById: new Map(symbols.map((symbol) => [symbol.id, symbol])),
    keptSymbolIds: new Set(resolvable.map((symbol) => symbol.id)),
    keptById: new Map(resolvable.map((symbol) => [symbol.id, symbol])),
    moduleOf,
    topLevelByModule: mapValues(topLevel(resolvable), byName),
    declaredByModule: mapValues(declaredPerModule, byName),
    // Dropping a declaration keeps it out of `resolved`, not out of what its name means.
    memberOwnersByModule: mapValues(
      topLevel(symbols.filter(listsItsMembers)),
      (owners) => new Set(owners.map((symbol) => symbol.name)),
    ),
    byQualifiedName: mapValues(perModule(symbols), byName),
    nameDepthByModule: mapValues(perModule(symbols), (declared) =>
      declared.reduce((deepest, { name }) => Math.max(deepest, name.split(SEPARATOR).length), 0),
    ),
    // What a module exports is what it writes, whatever a drop rule removed.
    exportsByModule: mapValues(exportingPerModule, clauseExportsOf),
    filesByLanguage,
    importableFilesByLanguage: mapValues(filesByLanguage, (files) =>
      [...files].some((file) => separatePackages.has(file))
        ? new Set([...files].filter((file) => !separatePackages.has(file)))
        : files,
    ),
    byComponent: mapValues(namedAcrossFiles, (perLanguage) =>
      mapValues(
        groupBy(perLanguage, (symbol) => componentKeyOf(symbol.component)),
        byName,
      ),
    ),
    byWorkspace: mapValues(namedAcrossFiles, byName),
  }
}

function withoutOwnExports(symbols: readonly IRSymbol[]): IRSymbol[] {
  const exported = mapValues(
    groupBy(symbols.filter(isNamedByExports), (symbol) => symbol.source.file),
    (members) => new Set(members.map((symbol) => symbol.name)),
  )
  return symbols.filter((symbol) => {
    const names = exported.get(symbol.source.file)
    return names === undefined || !pathsTo(symbol.name).some((path) => names.has(path))
  })
}

function isNamedByExports(symbol: IRSymbol): boolean {
  return isAssignedMember(symbol) && pathWithinExports(symbol.name.split(".")) !== null
}

const SEPARATOR = /\.|::/g

/** `a.B::c` and each name it is a member of: `a.B` and `a`. */
function pathsTo(qualifiedName: string): string[] {
  const separators = [...qualifiedName.matchAll(SEPARATOR)]
  return [qualifiedName, ...separators.map(({ index }) => qualifiedName.slice(0, index))]
}

export function isAssignedMember(symbol: IRSymbol): boolean {
  return symbol.derivedBy.includes(ASSIGNED_MEMBER_DERIVED_BY)
}

// A function or method written under `declare` is kept for the signature it declares, but `declare`
// says the value is defined elsewhere, so the resolver reads it as it reads a dropped Symbol.
function isResolvable(symbol: IRSymbol): boolean {
  if (symbol.dropped) return false
  return !(
    CALLABLE_KINDS.has(symbol.kind) && symbol.derivedBy.includes(AMBIENT_DECLARATION_DERIVED_BY)
  )
}

const CALLABLE_KINDS: ReadonlySet<SymbolKind> = new Set(["function", "method"])

const MEMBER_OWNER_KINDS: ReadonlySet<SymbolKind> = new Set(["class", "enum", "namespace"])

// `declare` says the value is defined elsewhere, which may declare members this file does not.
function listsItsMembers(symbol: IRSymbol): boolean {
  if (symbol.derivedBy.includes(AMBIENT_DECLARATION_DERIVED_BY)) return false
  return (
    declaresKind(symbol, MEMBER_OWNER_KINDS) ||
    symbol.derivedBy.includes("object-literal-initializer")
  )
}

// Each export is read as the clause that would write it: `export function f` as `export { f }`,
// `export default f` as `export { f as default }`, and `export = f` as TypeScript's `export=`.
function clauseExportsOf(symbols: readonly IRSymbol[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const symbol of symbols) {
    for (const name of exportNames(symbol)) {
      const names = out.get(name)
      if (names === undefined) out.set(name, [symbol.name])
      else names.push(symbol.name)
    }
  }
  return out
}

export function componentKeyOf(component: string | null | undefined): ComponentKey {
  return component ?? ""
}

function mapValues<K, V, W>(map: ReadonlyMap<K, V>, transform: (value: V) => W): Map<K, W> {
  return new Map([...map].map(([key, value]) => [key, transform(value)]))
}

const NO_SEPARATE_PACKAGES: ReadonlyMap<FilePath, string> = new Map()

function packageKeysOf(
  filesByLanguage: ReadonlyMap<Language, ReadonlySet<FilePath>>,
  layouts: ModuleLayouts,
  separatePackages: ReadonlyMap<FilePath, string>,
): Map<FilePath, ModuleKey> {
  const keys = new Map<FilePath, ModuleKey>()
  for (const [language, files] of filesByLanguage) {
    if (!isDirectoryPackage(layoutOf(layouts, language))) continue
    for (const file of files) keys.set(file, packageKey(language, file, separatePackages.get(file)))
  }
  return keys
}

function filesByLanguageOf(
  symbols: readonly IRSymbol[],
  moduleFiles: ReadonlyMap<Language, ReadonlySet<FilePath>>,
): Map<Language, ReadonlySet<FilePath>> {
  const files = mapValues(
    groupBy<IRSymbol, Language>(symbols, (symbol) => symbol.language),
    (perLanguage): ReadonlySet<FilePath> =>
      new Set(perLanguage.map((symbol) => symbol.source.file)),
  )
  for (const [language, paths] of moduleFiles) {
    files.set(language, new Set([...(files.get(language) ?? []), ...paths]))
  }
  return files
}
