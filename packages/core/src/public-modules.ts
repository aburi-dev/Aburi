import type {
  Component,
  PublicModule,
  PublicName,
  RelativePath,
  SymbolId,
  SymbolKind,
} from "@aburi/types"
import picomatch from "picomatch"
import type { ModuleExports, UnreadSource } from "./callgraph-exports"
import { exportsOf, publishedExportsOf, type ResolutionRun } from "./callgraph-scopes"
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

export type PublicSurface = Pick<Component, "id" | "publicApi">

/** Characters no path of one file a manifest names holds, but a glob or a Symbol id does. */
export const NOT_A_PATH: RegExp = /[*?[\]{}!#]/

export interface WorkspaceFiles {
  /** Found and not read: where a re-export may lead unseen. */
  readonly unread: ReadonlySet<string>
  readonly isTest: (file: string) => boolean
}

/**
 * What each Component's public modules export: the files its `publicApi` names, or matches outside
 * test files, of the languages whose modules export by name, and each module one of those exports
 * whole. A Component that names no such file is left out, since an empty list would say that it
 * exports nothing.
 */
export function publicModulesOf(
  run: ResolutionRun,
  surfaces: readonly PublicSurface[],
  { unread, isTest }: WorkspaceFiles,
): ReadonlyMap<PublicSurface["id"], readonly PublicModule[]> {
  const languages = languagesExportingByName(run)
  const matchable = [...languages.keys()].filter((file) => !isTest(file))
  const reader = new PublicNames(run, unread)
  const read = new Map<PublicSurface["id"], readonly PublicModule[]>()
  for (const { id, publicApi = [] } of surfaces) {
    const files = new Set(publicApi.flatMap((entry) => filesNamedBy(entry, languages, matchable)))
    if (files.size === 0) continue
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

function languagesExportingByName(run: ResolutionRun): ReadonlyMap<string, string> {
  const languages = new Map<string, string>()
  for (const [language, files] of run.table.filesByLanguage) {
    if (!namesWorkspacePackages(layoutOf(run.layouts, language))) continue
    for (const file of files) languages.set(file, language)
  }
  return languages
}

function filesNamedBy(
  entry: string,
  languages: ReadonlyMap<string, string>,
  matchable: readonly string[],
): readonly string[] {
  if (languages.has(entry)) return [entry]
  if (!NOT_A_PATH.test(entry) || entry.includes("#")) return []
  const matches = picomatch(entry, { dot: true, posix: true })
  return matchable.filter((file) => matches(file))
}

const TYPE_KINDS: ReadonlySet<SymbolKind> = new Set<SymbolKind>(["interface", "type"])

class PublicNames {
  readonly #run: ResolutionRun
  readonly #unreadFiles: ReadonlySet<string>
  readonly #exports: ModuleExports
  readonly #values: ModuleExports
  readonly #byFile = new Map<string, readonly PublicName[]>()

  constructor(run: ResolutionRun, unreadFiles: ReadonlySet<string>) {
    this.#run = run
    this.#unreadFiles = unreadFiles
    this.#exports = publishedExportsOf(run)
    this.#values = exportsOf(run)
  }

  of(language: string, file: string): readonly PublicName[] {
    const known = this.#byFile.get(file)
    if (known !== undefined) return known
    const { names, unread } = this.#exports.namesOf(language, file)
    const values = this.#values.namesOf(language, file).names
    const found = [...names].map((name): PublicName => {
      const read = this.#read(language, file, name)
      return values.has(name) || this.#namesTypesAlone(read) ? read : { ...read, typeOnly: true }
    })
    const stars = new Map<string, PublicName>()
    for (const source of unread) {
      const star = { name: WHOLE_MODULE, ...this.#leadsTo(language, source) }
      stars.set(JSON.stringify(star), star)
    }
    const read = [...found, ...stars.values()].sort(comparePublicNames)
    this.#byFile.set(file, read)
    return read
  }

  #read(language: string, file: string, name: string): PublicName {
    const answer = this.#exports.answerFor(language, file, name)
    if (answer.kind === "namespace") {
      return { name, file: answer.file as RelativePath, member: WHOLE_MODULE }
    }
    const symbols = "sites" in answer ? answer.sites.flatMap((site) => this.#declaredAt(site)) : []
    if (symbols.length > 0) return { name, symbols: [...new Set(symbols)].sort(compareCodeUnit) }
    const end = this.#exports.undeclared(language, file, name)
    if (end === null) return { name }
    const leadsTo =
      "source" in end ? this.#leadsTo(language, end.source) : { file: end.file as RelativePath }
    const renamed = end.member !== name && Object.keys(leadsTo).length > 0
    return { name, ...leadsTo, ...(renamed ? { member: end.member } : {}) }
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
      return symbol !== undefined && TYPE_KINDS.has(symbol.kind)
    })
  }

  /** The package a specifier names, or the workspace path of the file it does. */
  #leadsTo(
    language: string,
    { file, specifier }: UnreadSource,
  ): Pick<PublicName, "file" | "package"> {
    const relative = isRelativeSpecifier(specifier)
    const written = relative
      ? [{ fromDirectory: dirname(file), specifier }]
      : (this.#run.specifierPaths.get(file)?.get(specifier)?.paths ?? []).map((path) => ({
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
