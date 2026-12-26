import type { ImportEdge, Reexport } from "@aburi/types"
import type { SymbolTable } from "./callgraph-index"
import { isRelativeSpecifier, type SpecifierTarget } from "./callgraph-specifier"
import { DEFAULT_EXPORT_QNAME } from "./id"
import { DEFAULT_EXPORT_NAME, EXPORT_ASSIGNMENT_NAME } from "./import-edge"

/**
 * Where a module's export of a name is declared: in the module, or where its re-exports lead.
 * `declared` holds one site, or each default export of a module declaring several; `conflict`
 * holds the declarations star exports disagree on; `namespace` is a module exported whole under
 * the name; `outside` is a chain that left the workspace, as one through a workspace package whose
 * manifest names no file the scan read did not. `guessed` marks one whose re-exports
 * reached it through a guess at the sources of a package's built output.
 */
export type ExportAnswer =
  | {
      readonly kind: "declared"
      readonly sites: readonly ExportSite[]
      readonly guessed?: true
    }
  | { readonly kind: "conflict"; readonly sites: readonly ExportSite[] }
  | { readonly kind: "namespace"; readonly file: string; readonly guessed?: true }
  | { readonly kind: "outside" }
  | { readonly kind: "none" }

interface ExportSite {
  readonly file: string
  readonly name: string
}

const NO_ANSWER: ExportAnswer = { kind: "none" }
const OUTSIDE: ExportAnswer = { kind: "outside" }

const NAMESPACE_EXPORT = "*"

export interface ModuleExportSources {
  readonly table: SymbolTable
  readonly importsByFile: ReadonlyMap<string, readonly ImportEdge[]>
  /** By file: the names its own statements export, whether or not a Symbol stands for them. */
  readonly exportedNames: ReadonlyMap<string, readonly string[]>
  readonly targetOf: (language: string, file: string, specifier: string) => SpecifierTarget | null
  /** Whether a bare specifier names one of the workspace's packages, or a subpath of one. */
  readonly isWorkspacePackage: (language: string, specifier: string) => boolean
}

interface NamedReexport {
  readonly source: string
  readonly imported: string
}

/**
 * What a reader takes for an export: `names` everything an importer may write, `values` what it
 * may use as a value. `calls` follows `reexports` alone, and takes a declaration no evidence says
 * is exported for one.
 */
export type ExportReading = "calls" | "names" | "values"

/** What a module's own statements export: its import edges, and the names nothing else gives. */
interface Reexports {
  readonly named: ReadonlyMap<string, readonly NamedReexport[]>
  /** Names it exports without `named` saying from where, which hide what its stars export. */
  readonly written: ReadonlySet<string>
  readonly stars: readonly SpecifierTarget[]
  /** The specifiers of the star exports that lead to no file the scan read. */
  readonly unreadStars: readonly string[]
  /** One of those leaves the workspace. */
  readonly starsOutside: boolean
}

/** Where a re-export leads out of the files the scan read. */
export interface UnreadSource {
  /** The module that writes the re-export. */
  readonly file: string
  readonly specifier: string
}

/** What a module exports by name, its star exports followed. */
export interface ExportedNames {
  readonly names: ReadonlySet<string>
  /** The star exports whose names the scan cannot list. */
  readonly unread: readonly UnreadSource[]
}

/**
 * Where a name that leads to no declaration ends: at a module the scan did not read, which is one
 * of `sources`, or at `file`, which it read and where no Symbol stands for the name. `member` is
 * the name asked for there.
 */
export type UndeclaredExport =
  | { readonly sources: readonly UnreadSource[]; readonly member: string }
  | { readonly file: string; readonly member: string }

/** The modules star exports lead to from one, itself included. */
interface StarReach {
  /** By file: whether every way to it passes a guess. */
  readonly files: ReadonlyMap<string, boolean>
  readonly outside: boolean
}

interface Answered {
  readonly answer: ExportAnswer
  /** False when a cycle cut the search short, so the answer holds for this search alone. */
  readonly whole: boolean
}

/** Answers what each module exports a name as, through its re-exports. */
export class ModuleExports {
  readonly #sources: ModuleExportSources
  readonly #reading: ExportReading
  // What a pair answers in every search, no cycle having cut it short.
  readonly #answers = new Map<string, ExportAnswer>()
  // What a search answers that began at the pair, a cycle through it cut where it comes back.
  // Another search cuts that cycle elsewhere, so it is never handed one of these.
  readonly #begunAt = new Map<string, ExportAnswer>()
  readonly #reexports = new Map<string, Reexports>()
  readonly #starReaches = new Map<string, StarReach>()
  // By name, the files a star export leads to that export it themselves: asking each of a barrel's
  // modules for each name imported from it would cost their product.
  readonly #starExporters = new Map<string, Set<string>>()
  readonly #filesWithExporters = new Set<string>()

  constructor(sources: ModuleExportSources, reading: ExportReading) {
    this.#sources = sources
    this.#reading = reading
  }

  answerFor(language: string, file: string, name: string): ExportAnswer {
    const key = answerKey(language, file, name)
    const known = this.#begunAt.get(key)
    if (known !== undefined) return known
    const { answer } = this.#ask(language, file, name, new Set())
    this.#begunAt.set(key, answer)
    return answer
  }

  /** The names a module exports, as another module may import them. */
  namesOf(language: string, file: string): ExportedNames {
    const names = new Set(this.#ownNames(language, file))
    const unread: UnreadSource[] = []
    for (const reached of this.#starReachOf(language, file).files.keys()) {
      for (const specifier of this.#reexportsOf(language, reached).unreadStars) {
        unread.push({ file: reached, specifier })
      }
      if (reached === file) continue
      for (const name of this.#ownNames(language, reached)) {
        if (!NOT_PASSED_ON.has(name)) names.add(name)
      }
    }
    return { names, unread }
  }

  /** For a name `answerFor` finds no declaration of; null where its re-exports loop. */
  undeclared(
    language: string,
    file: string,
    name: string,
    visited: Set<string> = new Set(),
  ): UndeclaredExport | null {
    const key = answerKey(language, file, name)
    if (visited.has(key)) return null
    visited.add(key)
    const { named, written } = this.#reexportsOf(language, file)
    const reexports = named.get(name)
    for (const { source: specifier, imported } of reexports ?? []) {
      const target = this.#sources.targetOf(language, file, specifier)
      if (target === null) return { sources: [{ file, specifier }], member: imported }
      const answer = this.undeclared(language, target.file, imported, visited)
      if (answer !== null) return answer
    }
    if (reexports !== undefined) return null
    if (written.has(name) || NOT_PASSED_ON.has(name)) return { file, member: name }
    for (const reached of this.#starReachOf(language, file).files.keys()) {
      const exported = this.#reexportsOf(language, reached)
      if (exported.named.has(name) || exported.written.has(name)) {
        const answer = this.undeclared(language, reached, name, visited)
        if (answer !== null) return answer
      }
    }
    const sources = this.namesOf(language, file).unread
    return sources.length === 0 ? { file, member: name } : { sources, member: name }
  }

  #ownNames(language: string, file: string): readonly string[] {
    const { table, exportedNames } = this.#sources
    return [
      ...(table.exportsByModule.get(table.moduleOf(file))?.keys() ?? []),
      ...this.#reexportsOf(language, file).named.keys(),
      ...(exportedNames.get(file) ?? []),
    ]
  }

  /**
   * Whether a whole-module binding, called through `path`, is the value the module exports with
   * `export =`, followed or not. CommonJS may export names beside it, and `path` may start with
   * one of them.
   */
  bindsAssignment(language: string, file: string, path: readonly string[]): boolean {
    const { table } = this.#sources
    const exported = table.exportsByModule.get(table.moduleOf(file))
    const [member] = path
    if (member !== undefined && exported?.has(member) === true) return false
    return (
      exported?.has(EXPORT_ASSIGNMENT_NAME) === true ||
      this.#reexportsOf(language, file).named.has(EXPORT_ASSIGNMENT_NAME)
    )
  }

  #ask(language: string, file: string, name: string, visited: Set<string>): Answered {
    const key = answerKey(language, file, name)
    const known = this.#answers.get(key)
    if (known !== undefined) return { answer: known, whole: true }
    // What a revisit could find, the first visit found and handed up to the search's answer.
    if (visited.has(key)) return { answer: NO_ANSWER, whole: false }
    visited.add(key)
    const answered = this.#search(language, file, name, visited)
    if (answered.whole) this.#answers.set(key, answered.answer)
    return answered
  }

  #search(language: string, file: string, name: string, visited: Set<string>): Answered {
    const declared = this.#declaredExport(file, name)
    if (declared !== null) return { answer: declared, whole: true }
    // A language may re-export one name through two edges, as Python reads `from a import b` both
    // as a name `a` declares and as the submodule `a.b`: the first that leads to an answer gives it.
    let unanswered: ExportAnswer | null = null
    let whole = true
    const { named, written } = this.#reexportsOf(language, file)
    for (const reexport of named.get(name) ?? []) {
      const answered = this.#followNamed(language, file, reexport, visited)
      whole &&= answered.whole
      const { answer } = answered
      if (answer.kind !== "none" && answer.kind !== "outside") return { answer, whole }
      unanswered ??= answer
    }
    if (unanswered !== null) return { answer: unanswered, whole }
    if (written.has(name)) return { answer: NO_ANSWER, whole: true }
    // The default export of a module that writes `export =` is that value, as `esModuleInterop` has it.
    if (name === DEFAULT_EXPORT_NAME) {
      return this.#ask(language, file, EXPORT_ASSIGNMENT_NAME, visited)
    }
    // `export *` passes on neither.
    if (name === EXPORT_ASSIGNMENT_NAME) return { answer: NO_ANSWER, whole: true }
    return this.#followStars(language, file, name, visited)
  }

  #followNamed(
    language: string,
    file: string,
    { source, imported }: NamedReexport,
    visited: Set<string>,
  ): Answered {
    const target = this.#sources.targetOf(language, file, source)
    if (target === null) {
      return { answer: this.#leavesWorkspace(language, source) ? OUTSIDE : NO_ANSWER, whole: true }
    }
    if (imported === NAMESPACE_EXPORT) {
      return {
        answer: withGuess({ kind: "namespace", file: target.file }, target.guessed),
        whole: true,
      }
    }
    const answered = this.#ask(language, target.file, imported, visited)
    return { answer: withGuess(answered.answer, target.guessed), whole: answered.whole }
  }

  #followStars(language: string, file: string, name: string, visited: Set<string>): Answered {
    const reach = this.#starReachOf(language, file)
    const exporters = filesInBoth(this.#starExporters.get(name) ?? NO_FILES, reach.files)
    const [only, ...others] = exporters
    if (only === undefined) return { answer: reach.outside ? OUTSIDE : NO_ANSWER, whole: true }
    if (others.length === 0) {
      const answered = this.#ask(language, only, name, visited)
      if (answered.answer.kind !== "none" || !reach.outside) {
        const guessed = reach.files.get(only) === true
        return { answer: withGuess(answered.answer, guessed), whole: answered.whole }
      }
    }
    // What leaves the workspace may lie behind the one exporter, whose own export hides it: only a
    // walk that stops there tells.
    return this.#chooseAmongStars(language, file, name, new Set(exporters), visited)
  }

  // A module that exports the name itself hides what its own star exports lead to under it.
  #chooseAmongStars(
    language: string,
    file: string,
    name: string,
    exporters: ReadonlySet<string>,
    visited: Set<string>,
  ): Answered {
    const reach = this.#walkStars(language, file, exporters)
    const found: ExportAnswer[] = []
    let { outside } = reach
    let whole = true
    for (const [reached, guessed] of reach.files) {
      if (!exporters.has(reached)) continue
      const answered = this.#ask(language, reached, name, visited)
      whole &&= answered.whole
      if (answered.answer.kind === "outside") outside = true
      else if (answered.answer.kind !== "none") found.push(withGuess(answered.answer, guessed))
    }
    const [only, ...others] = distinctAnswers(found)
    if (only === undefined) return { answer: outside ? OUTSIDE : NO_ANSWER, whole }
    if (others.length === 0) return { answer: only, whole }
    const sites = [only, ...others].flatMap((answer) => ("sites" in answer ? answer.sites : []))
    return { answer: { kind: "conflict", sites }, whole }
  }

  #starReachOf(language: string, file: string): StarReach {
    const key = moduleKey(language, file)
    const known = this.#starReaches.get(key)
    if (known !== undefined) return known
    const reach = this.#walkStars(language, file, NO_FILES)
    for (const reached of reach.files.keys()) this.#addExporter(language, reached)
    this.#starReaches.set(key, reach)
    return reach
  }

  #walkStars(language: string, from: string, endingAt: ReadonlySet<string>): StarReach {
    const files = new Map<string, boolean>()
    let outside = false
    // Every way that passes no guess is walked before one that does.
    const vouched = [from]
    const guesses: string[] = []
    for (;;) {
      const guessed = vouched.length === 0
      const file = vouched.pop() ?? guesses.pop()
      if (file === undefined) return { files, outside }
      if (files.has(file)) continue
      files.set(file, guessed)
      if (endingAt.has(file)) continue
      const { stars, starsOutside } = this.#reexportsOf(language, file)
      outside ||= starsOutside
      for (const star of stars) (guessed || star.guessed ? guesses : vouched).push(star.file)
    }
  }

  #addExporter(language: string, file: string): void {
    const key = moduleKey(language, file)
    if (this.#filesWithExporters.has(key)) return
    this.#filesWithExporters.add(key)
    const { table } = this.#sources
    const module = table.moduleOf(file)
    const declared = [
      table.topLevelByModule.get(module)?.keys(),
      table.memberOwnersByModule.get(module),
    ]
    const names = [
      ...this.#ownNames(language, file),
      ...(this.#reading === "calls" ? declared.flatMap((some) => [...(some ?? [])]) : []),
    ]
    for (const name of names) {
      const exporters = this.#starExporters.get(name)
      if (exporters === undefined) this.#starExporters.set(name, new Set([file]))
      else exporters.add(file)
    }
  }

  /** Of a specifier that reaches no file the scan read. */
  #leavesWorkspace(language: string, specifier: string): boolean {
    return !isRelativeSpecifier(specifier) && !this.#sources.isWorkspacePackage(language, specifier)
  }

  #reexportsOf(language: string, file: string): Reexports {
    const key = moduleKey(language, file)
    const known = this.#reexports.get(key)
    if (known !== undefined) return known
    const named = new Map<string, NamedReexport[]>()
    const stars: SpecifierTarget[] = []
    const unreadStars: string[] = []
    const written = new Set(this.#sources.exportedNames.get(file))
    let starsOutside = false
    for (const edge of this.#sources.importsByFile.get(file) ?? []) {
      if (edge.dynamic) continue
      const { reexports, all, typesAlone } = followedBy(edge, this.#reading)
      for (const exported of typesAlone) written.add(exported)
      for (const { exported, imported } of reexports) {
        const reexport = { source: edge.source, imported }
        const same = named.get(exported)
        if (same === undefined) named.set(exported, [reexport])
        else same.push(reexport)
      }
      if (!all) continue
      const target = this.#sources.targetOf(language, file, edge.source)
      if (target !== null) stars.push(target)
      else {
        unreadStars.push(edge.source)
        starsOutside ||= this.#leavesWorkspace(language, edge.source)
      }
    }
    const found = { named, written, stars, unreadStars, starsOutside }
    this.#reexports.set(key, found)
    return found
  }

  #declaredExport(file: string, name: string): ExportAnswer | null {
    const { table } = this.#sources
    // `export { stringType as string }` exports the declaration under the clause's name, which a
    // declaration of that name, if the module has one, does not then hold.
    const exported =
      name === DEFAULT_EXPORT_NAME
        ? defaultExportsOf(table, file)
        : (table.exportsByModule.get(table.moduleOf(file))?.get(name) ?? [])
    if (exported.length > 0) {
      return { kind: "declared", sites: exported.map((declared) => ({ file, name: declared })) }
    }
    if (this.#reading !== "calls" || NOT_PASSED_ON.has(name)) return null
    const module = table.moduleOf(file)
    const declares =
      table.topLevelByModule.get(module)?.has(name) === true ||
      table.memberOwnersByModule.get(module)?.has(name) === true
    return declares ? { kind: "declared", sites: [{ file, name }] } : null
  }
}

interface Followed {
  readonly reexports: readonly Reexport[]
  /** The edge is a star export the reading follows. */
  readonly all: boolean
  /** The names the edge exports as types alone, where the reading stops at them. */
  readonly typesAlone: readonly string[]
}

function followedBy(edge: ImportEdge, reading: ExportReading): Followed {
  const { reexports = [], typeReexports = [] } = edge
  const all = edge.reexportsAll === true
  const typesAlone = typeReexports.map(({ exported }) => exported)
  switch (reading) {
    case "names":
      return {
        reexports: [...reexports, ...typeReexports],
        all: all || edge.typeReexportsAll === true,
        typesAlone: [],
      }
    case "values":
      return {
        reexports: reexports.filter(({ exported }) => !typesAlone.includes(exported)),
        all,
        typesAlone,
      }
    case "calls":
      return { reexports, all, typesAlone }
  }
}

const NO_FILES: ReadonlySet<string> = new Set()

/** What `export *` passes on of neither. */
const NOT_PASSED_ON: ReadonlySet<string> = new Set([DEFAULT_EXPORT_NAME, EXPORT_ASSIGNMENT_NAME])

// Neither a language id nor a path holds NUL, and the name comes last: the key splits one way.
function answerKey(language: string, file: string, name: string): string {
  return `${moduleKey(language, file)}\0${name}`
}

function moduleKey(language: string, file: string): string {
  return `${language}\0${file}`
}

function filesInBoth(
  files: ReadonlySet<string>,
  others: ReadonlyMap<string, unknown>,
): readonly string[] {
  return files.size <= others.size
    ? [...files].filter((file) => others.has(file))
    : [...others.keys()].filter((file) => files.has(file))
}

// Two modules that re-export one declaration agree. Where only one of them is reached through a
// guess, the other vouches for the answer.
function distinctAnswers(answers: readonly ExportAnswer[]): ExportAnswer[] {
  const byKey = new Map<string, ExportAnswer>()
  for (const answer of answers) {
    const key =
      "sites" in answer
        ? `${answer.kind}\0${answer.sites.map((site) => `${site.file}\0${site.name}`).join("\n")}`
        : answer.kind === "namespace"
          ? `*\0${answer.file}`
          : answer.kind
    const kept = byKey.get(key)
    if (kept === undefined || ("guessed" in kept && !("guessed" in answer))) byKey.set(key, answer)
  }
  return [...byKey.values()]
}

function withGuess(answer: ExportAnswer, guessed: boolean): ExportAnswer {
  if (!guessed || "guessed" in answer) return answer
  return answer.kind === "declared" || answer.kind === "namespace"
    ? { ...answer, guessed: true }
    : answer
}

// The file's `<default>` is its default export whatever export token it carries, or none.
function defaultExportsOf(table: SymbolTable, file: string): readonly string[] {
  const module = table.moduleOf(file)
  const exported = table.exportsByModule.get(module)?.get(DEFAULT_EXPORT_NAME) ?? []
  if (exported.includes(DEFAULT_EXPORT_QNAME)) return exported
  if (table.topLevelByModule.get(module)?.has(DEFAULT_EXPORT_QNAME) !== true) return exported
  return [...exported, DEFAULT_EXPORT_QNAME]
}
