import type { Component, PublicModule, PublicName, RelativePath, SymbolId } from "@aburi/types"
import type { ModuleExports, UnreadSource } from "./callgraph-exports"
import { publishedExportsOf, type ResolutionRun } from "./callgraph-scopes"
import {
  dirname,
  isRelativeSpecifier,
  joinPosix,
  layoutOf,
  namesWorkspacePackages,
  resolveRelativeSpecifier,
} from "./callgraph-specifier"
import { documentPathOrViolation } from "./id"
import { compareBy, compareCodeUnit, comparePublicNames } from "./order"
import { publicFilesOf } from "./public-api"
import { namesTypeAlone } from "./type-kinds"

export type PublicSurface = Pick<Component, "id" | "publicApi">

export interface WorkspaceFiles {
  /**
   * Found and not read, or read and withdrawn: where a re-export may lead unseen, and no module of
   * which the Document holds the Symbols.
   */
  readonly unread: ReadonlySet<string>
  readonly isTest: (file: string) => boolean
}

/**
 * What each Component's public modules export: the files its `publicApi` names, or matches outside
 * test files, of the languages whose modules export by name, and each module one of those exports
 * whole. A Component that declares a `publicApi` is given a list, empty where the scan read no such
 * file: that says it was looked for, as leaving the Component out would not.
 */
export function publicModulesOf(
  run: ResolutionRun,
  surfaces: readonly PublicSurface[],
  { unread, isTest }: WorkspaceFiles,
): ReadonlyMap<PublicSurface["id"], readonly PublicModule[]> {
  const languages = languagesExportingByName(run, unread)
  const reader = new PublicNames(run, unread)
  const read = new Map<PublicSurface["id"], readonly PublicModule[]>()
  for (const { id, publicApi } of surfaces) {
    if (publicApi === undefined) continue
    const surface = publicFilesOf(publicApi)
    const files = new Set(
      [...languages.keys()].filter(
        (file) => surface.names(file) || (!isTest(file) && surface.matches(file)),
      ),
    )
    const modules: PublicModule[] = []
    // A set's iteration takes in what is added to it on the way.
    for (const file of files) {
      const language = languages.get(file)
      if (language === undefined) continue
      const names = reader.of(language, file)
      modules.push({ file: file as RelativePath, names: [...names] })
      for (const name of names) {
        if (name.file !== undefined && name.member === WHOLE_MODULE) files.add(name.file)
      }
    }
    read.set(id, modules.sort(compareBy((module) => module.file)))
  }
  return read
}

/** How an edge, a public name and a star export each spell a whole module. */
const WHOLE_MODULE = "*"

function languagesExportingByName(
  run: ResolutionRun,
  unread: ReadonlySet<string>,
): ReadonlyMap<string, string> {
  const languages = new Map<string, string>()
  for (const [language, files] of run.table.filesByLanguage) {
    if (!namesWorkspacePackages(layoutOf(run.layouts, language))) continue
    for (const file of files) if (!unread.has(file)) languages.set(file, language)
  }
  return languages
}

// ECMAScript lets a string name an export, and these two the format has no spelling for: it writes
// no empty name, and `*` stands for a star export.
const UNSPELLABLE: ReadonlySet<string> = new Set(["", WHOLE_MODULE])

/** Where the re-exports of a name end. `unknown` is a loop, or star exports that may each give it. */
type NameEnd =
  | { readonly kind: "symbols"; readonly symbols: SymbolId[] }
  | { readonly kind: "module"; readonly file: string }
  | { readonly kind: "unread"; readonly from: Origin; readonly member: string }
  | { readonly kind: "undeclared"; readonly file: string; readonly member: string }
  | { readonly kind: "unknown" }

type Origin = Pick<PublicName, "file" | "package">

class PublicNames {
  readonly #run: ResolutionRun
  readonly #unreadFiles: ReadonlySet<string>
  readonly #exports: ModuleExports
  readonly #values: ModuleExports
  readonly #byFile = new Map<string, readonly PublicName[]>()

  constructor(run: ResolutionRun, unreadFiles: ReadonlySet<string>) {
    this.#run = run
    this.#unreadFiles = unreadFiles
    this.#exports = publishedExportsOf(run, unreadFiles, "names")
    this.#values = publishedExportsOf(run, unreadFiles, "values")
  }

  of(language: string, file: string): readonly PublicName[] {
    const known = this.#byFile.get(file)
    if (known !== undefined) return known
    const exported = this.#exports.namesOf(language, file)
    const values = this.#values.namesOf(language, file)
    const names = [...exported.names]
      .filter((name) => !UNSPELLABLE.has(name))
      .map((name): PublicName => {
        const end = this.#endOf(this.#exports, language, file, name)
        const read = spelled(name, end)
        const asValue =
          values.names.has(name) && arrives(this.#endOf(this.#values, language, file, name), end)
        return asValue || this.#namesTypesAlone(read) ? read : { ...read, typeOnly: true }
      })
    const read = [...names, ...this.#stars(language, exported.unread, values.unread)].sort(
      comparePublicNames,
    )
    this.#byFile.set(file, read)
    return read
  }

  /** One entry for each module, a value of which any of its star exports passes on. */
  #stars(
    language: string,
    sources: readonly UnreadSource[],
    ofValues: readonly UnreadSource[],
  ): PublicName[] {
    const stars = new Map<string, PublicName>()
    const add = (source: UnreadSource, typeOnly: Pick<PublicName, "typeOnly">): void => {
      const origin = this.#originOf(language, source)
      stars.set(JSON.stringify(origin), { name: WHOLE_MODULE, ...origin, ...typeOnly })
    }
    for (const source of sources) add(source, { typeOnly: true })
    for (const source of ofValues) add(source, {})
    return [...stars.values()]
  }

  #endOf(exports: ModuleExports, language: string, file: string, name: string): NameEnd {
    const answer = exports.answerFor(language, file, name)
    if (answer.kind === "namespace") return { kind: "module", file: answer.file }
    const symbols = "sites" in answer ? answer.sites.flatMap((site) => this.#declaredAt(site)) : []
    if (symbols.length > 0) {
      return { kind: "symbols", symbols: [...new Set(symbols)].sort(compareCodeUnit) }
    }
    const end = exports.undeclared(language, file, name)
    if (end === null) return { kind: "unknown" }
    if (!("sources" in end)) return { kind: "undeclared", ...end }
    const origins = new Map(
      end.sources.map((source) => {
        const origin = this.#originOf(language, source)
        return [JSON.stringify(origin), origin]
      }),
    )
    const [from, ...others] = origins.values()
    return from === undefined || others.length > 0
      ? { kind: "unknown" }
      : { kind: "unread", from, member: end.member }
  }

  #declaredAt({ file, name }: { readonly file: string; readonly name: string }): SymbolId[] {
    const { table } = this.#run
    const declared = table.byQualifiedName.get(table.moduleOf(file))?.get(name) ?? []
    return declared.map((symbol) => symbol.id)
  }

  #namesTypesAlone({ symbols = [] }: PublicName): boolean {
    if (symbols.length === 0) return false
    return symbols.every((id) => {
      const symbol = this.#run.table.allById.get(id)
      return symbol !== undefined && namesTypeAlone(symbol.kind)
    })
  }

  /** The package a specifier names, or the workspace path of the file it does. */
  #originOf(language: string, { file, specifier }: UnreadSource): Origin {
    const relative = isRelativeSpecifier(specifier)
    const mapped = this.#run.specifierPaths.get(file)?.get(specifier)
    const written = relative
      ? [{ fromDirectory: dirname(file), specifier }]
      : [...(mapped?.paths ?? []), ...(mapped?.guessed ?? [])].map((path) => ({
          fromDirectory: "",
          specifier: path,
        }))
    for (const path of written) {
      const layout = layoutOf(this.#run.layouts, language)
      const found = resolveRelativeSpecifier({ ...path, layout, knownFiles: this.#unreadFiles })
      if (found !== null) return { file: found as RelativePath }
    }
    if (!relative) return { package: specifier }
    // What the language does not read, such as a `.vue` file, is named as the specifier spells it.
    const path = documentPathOrViolation(joinPosix(dirname(file), specifier) ?? "")
    return typeof path === "string" ? { file: path } : {}
  }
}

function spelled(name: string, end: NameEnd): PublicName {
  switch (end.kind) {
    case "symbols":
      return { name, symbols: end.symbols }
    case "module":
      return { name, file: end.file as RelativePath, member: WHOLE_MODULE }
    case "undeclared":
      return { name, file: end.file as RelativePath, ...renamedFrom(name, end.member) }
    case "unread": {
      const spells = end.from.file !== undefined || end.from.package !== undefined
      return { name, ...end.from, ...(spells ? renamedFrom(name, end.member) : {}) }
    }
    case "unknown":
      return { name }
  }
}

function renamedFrom(name: string, member: string): Pick<PublicName, "member"> {
  return member === name ? {} : { member }
}

/**
 * Whether the exports of values alone lead a name to where all of them do. They stop at the module
 * that passes it on as a type, which then gives no such value.
 */
function arrives(value: NameEnd, end: NameEnd): boolean {
  return value.kind !== "undeclared" || (end.kind === "undeclared" && end.file === value.file)
}
