import { isBuiltin } from "node:module"
import {
  type CallArguments,
  type CallCandidate,
  type CallSiteRef,
  type ExtractionContext,
  type ImportEdge,
  type ImportedResult,
  type ImportedValue,
  type ImportResolver,
  isSubmoduleReading,
  type LanguagePlugin,
  type ModuleLayout,
  type OpaqueAstNode,
  type PackageReference,
  type ParsedTree,
  type SourceFile,
  type SymbolCandidate,
  type SymbolKind,
  type TypeDeclaration,
} from "@aburi/types"
import { isCallArguments, isCallSiteRef } from "../call-site"
import {
  dirname,
  ECMASCRIPT_MODULE_LAYOUT,
  isRelativeSpecifier,
  type MappedSpecifier,
  namesWorkspacePackages,
  resolveRelativeSpecifier,
} from "../callgraph-specifier"
import { toNfc } from "../codepoints"
import { packageName, type WorkspacePackage } from "../component-manifest"
import { exportNames } from "../export-names"
import { sha256Hex } from "../fingerprint/hash"
import { memberSeparator } from "../id"
import {
  DEFAULT_EXPORT_NAME,
  decoratorReference,
  EXPORT_ASSIGNMENT_NAME,
  pastNamespaceBinding,
  splitAliasedImportName,
  withoutBindings,
} from "../import-edge"
import { compareCodeUnit } from "../order"
import { buildDependencyPlacement, type DependencyPlacement } from "./attribute"
import { withoutQuery } from "./component-edges"
import type { DiscoveredFile } from "./discover"
import {
  companionReadOnce,
  type ExtractionEvent,
  edgesReadOnce,
  eventLogger,
  resolverCreatedOnce,
  sourcesReadOnce,
  targetResolvedOnce,
} from "./extraction-events"
import { describeJsonType, describeThrown } from "./faults"
import { type CacheFact, Learned, Learning, LearningMemo, type ResolverAnswer } from "./learned"
import { normalizeCandidates, normalizeImportEdges } from "./normalize"
import { builtOutputGuesses, packageEntryPaths } from "./package-entry"
import type { ScannedPackage } from "./packages"
import { releaseParsedTree, type TreeReleaseFailure } from "./pipeline"
import type { LanguageRouter } from "./route"

type Language = LanguagePlugin<unknown, unknown>

export interface ImportOriginsInput {
  workspaceRoot: string
  installedRoot?: string
  /** `config.respectGitignore`, handed to each language's resolver. */
  respectGitignore: boolean
  /** `config.ignore`, handed to each language's resolver. */
  configIgnore: readonly string[]
  files: readonly DiscoveredFile[]
  workspacePackages: readonly WorkspacePackage[]
  /** What each `package.json` the scan walked records. */
  packages: readonly ScannedPackage[]
  router: LanguageRouter
  loadSource(file: DiscoveredFile): Promise<SourceFile>
  record(event: ExtractionEvent): void
  /** Set where effect plugins are loaded, whose reads take a module's declarations as well. */
  declarations?: DeclarationReadContext
  /** Whether an effect plugin reads what the names a module exports hold (`attachValues`). */
  readsImportedValues: boolean
}

interface Hop {
  readonly source: string
  readonly imported: string
}

/** The hop a chain of re-exports leaves the workspace by. */
interface PackageExport extends Hop {
  /**
   * The module writing the hop depends on the package. Without it the specifier may as well be a
   * path alias whose configuration the scan could not read.
   */
  readonly external: boolean
}

function packagesByName(
  packages: readonly WorkspacePackage[],
): ReadonlyMap<string, WorkspacePackage | null> {
  const byName = new Map<string, WorkspacePackage | null>()
  for (const pkg of packages) byName.set(pkg.name, byName.has(pkg.name) ? null : pkg)
  return byName
}

/** Where a specifier leads: a workspace file, out of the workspace, or nowhere the resolver could say. */
type Target = { readonly file: string } | "outside" | "fault"

/**
 * What a name an edge binds leads to: see `ImportEdge.upstream`, and `ImportEdge.origins` and
 * `originNames` for the package and the name it exports there.
 */
interface Upstream {
  readonly sources: readonly string[]
  readonly origin: PackageExport | null
}

/**
 * What following a name into a module found: where it leads, `absent` for an `export *` target
 * that does not export it, `null` where it could not be followed.
 */
type Followed = Upstream | "absent" | null

/** A class a module declares: the members it declares itself and the name its `extends` writes. */
export interface DeclaredClass {
  readonly methods: ReadonlySet<string>
  /** The members of the class itself, a method or any other value. */
  readonly statics: ReadonlySet<string>
  /** The other members it gives a value, which hide an inherited method: nothing says what they call. */
  readonly fields: ReadonlySet<string>
  readonly superclass: string | undefined
}

/** The classes a module declares at its top level, by name. */
export type DeclaredClasses = ReadonlyMap<string, DeclaredClass>

/** What the classes a file's calls are made on say of the members called. */
export interface ReceiverClasses {
  /** The calls of a member a workspace class declares, itself or through a workspace class it extends. */
  readonly members: ReadonlySet<CallCandidate>
  /** The calls on a class of a static member it or a workspace class it extends declares. */
  readonly statics: ReadonlySet<CallCandidate>
  /** The calls of a member a workspace class inherits from a package's class, with that class. */
  readonly inherited: ReadonlyMap<CallCandidate, PackageReference>
}

/** What the workspace declares the types a call's receiver is reached through as. */
export type ReceiverTypeDeclarations = Pick<
  CallCandidate,
  "receiverTypeDeclaration" | "receiverRootTypeDeclaration"
>

/** What a variable is declared to hold: the type its declaration names, or the call it holds the result of. */
export type DeclaredValue =
  | { readonly type: string; readonly call?: never }
  | {
      readonly call: string
      readonly type?: never
      readonly args?: CallArguments
      readonly receiverCall?: CallSiteRef
    }

/**
 * What a module's own top-level declarations are: its classes, what its variables hold, and the
 * names it exports them by.
 */
export interface ModuleDeclarations {
  readonly classes: DeclaredClasses
  /** The functions and the methods it declares, by the path a call of one writes: `billing.charge`. */
  readonly functions: ReadonlySet<string>
  /**
   * By declared name, and under `EXPORT_ASSIGNMENT_NAME` for the object the module assigns to its
   * exports: the members an object literal gives a name or a member path, by that name or path.
   */
  readonly objects: ReadonlyMap<string, ReadonlyMap<string, string>>
  /**
   * By declared name, the variables whose declaration names a type or a call. A call made on another
   * of them is named from what that one holds: `MongoClient.db` for `client.db("app")` beside
   * `const client = new MongoClient(url)`.
   */
  readonly values: ReadonlyMap<string, DeclaredValue>
  /** The declared name behind each name the module exports from its own declarations. */
  readonly exports: ReadonlyMap<string, string>
  /** Every name the module declares at its top level, exported or not. */
  readonly declared: ReadonlySet<string>
  /** Of those names, what the ones a type can be written with are declared as. */
  readonly types: ReadonlyMap<string, TypeDeclaration>
}

/** What reading another module's declarations takes from the scan. */
export type DeclarationReadContext = Pick<ExtractionContext, "registry" | "config">

/**
 * One parse of a module: its edges, `null` where it could not be read, and its declarations, `null`
 * where the parse was not asked for them.
 */
interface ModuleRead {
  readonly edges: readonly ImportEdge[] | null
  readonly declarations: ModuleDeclarations | null
}

/** A file a framework plugin reads beside the one being extracted, parsed by its language. */
export interface OpenedCompanion {
  readonly file: SourceFile
  readonly language: LanguagePlugin<unknown, unknown>
  /** Null where the language gave none; the reader releases it. */
  readonly tree: ParsedTree | null
}

/** A bare specifier a file imports through and the paths it maps to. */
export type SpecifierPaths = readonly [specifier: string, mapped: MappedSpecifier]

const NAMESPACE = "*"

const NO_PACKAGE_MAPPING: Required<MappedSpecifier> = { paths: [], guessed: [] }

export interface Revalidated {
  readonly holds: boolean
  readonly events: readonly ExtractionEvent[]
}

/** A language's import resolver, and what creating it said as a fact a cached extraction checks. */
interface CreatedResolver {
  readonly resolver: ImportResolver | "none" | "fault"
  readonly created: string
  readonly learned: Learned
}

// A module another file leads to is parsed once per thread, so an effect plugin's gate, a call's
// class and a decorator's origin cost one parse of each module the workspace imports from. Its
// declarations are read in that parse only where they are asked for, or an effect plugin reads
// imported values, as reading them is costlier than its edges; a module asked for them only after
// its edges were read is parsed again.
// Each remembered answer keeps what computing it learned and said, and hands it to every file that
// reads the answer, so what a file's extraction learns and says does not depend on which files the
// thread extracted before it.
export class ImportOrigins {
  readonly #input: ImportOriginsInput
  readonly #files: ReadonlyMap<string, DiscoveredFile>
  readonly #knownFiles: ReadonlySet<string>
  /** By name; null for a name several manifests share, which leaves no way to tell them apart. */
  readonly #workspacePackages: ReadonlyMap<string, WorkspacePackage | null>
  readonly #dependsOn: DependencyPlacement
  readonly #learning: Learning
  readonly #resolvers = new Map<Language, CreatedResolver>()
  readonly #edges: LearningMemo<string, readonly ImportEdge[]>
  readonly #targets: LearningMemo<string, Target>
  readonly #mapped: LearningMemo<string, ResolverAnswer>
  readonly #packageMappings: LearningMemo<string, Required<MappedSpecifier>>
  readonly #builtSources: LearningMemo<string, ResolverAnswer>
  readonly #sources = new Map<string, readonly string[]>()
  readonly #upstreamTargets: LearningMemo<string, Target>
  readonly #declarations: LearningMemo<string, ModuleDeclarations>
  readonly #values: LearningMemo<string, ImportedValue | null>
  readonly #results: LearningMemo<string, ImportedResult | null>
  readonly #instanceMethods: LearningMemo<string, ReadonlySet<string>>
  readonly #members: LearningMemo<string, boolean>
  readonly #reads: LearningMemo<string, ModuleRead>
  readonly #companions: LearningMemo<string, SourceFile | null>
  readonly #digests = new Map<string, Promise<string | null>>()
  readonly #unreadable = new Set<string>()

  constructor(input: ImportOriginsInput) {
    this.#input = input
    this.#files = new Map(input.files.map((file) => [file.path, file]))
    this.#knownFiles = new Set(this.#files.keys())
    this.#workspacePackages = packagesByName(input.workspacePackages)
    this.#dependsOn = buildDependencyPlacement(input.packages)
    this.#learning = new Learning({ learn: () => {}, record: (event) => input.record(event) })
    this.#edges = new LearningMemo(this.#learning)
    this.#targets = new LearningMemo(this.#learning)
    this.#mapped = new LearningMemo(this.#learning)
    this.#packageMappings = new LearningMemo(this.#learning)
    this.#builtSources = new LearningMemo(this.#learning)
    this.#upstreamTargets = new LearningMemo(this.#learning)
    this.#declarations = new LearningMemo(this.#learning)
    this.#values = new LearningMemo(this.#learning)
    this.#results = new LearningMemo(this.#learning)
    this.#instanceMethods = new LearningMemo(this.#learning)
    this.#members = new LearningMemo(this.#learning)
    this.#reads = new LearningMemo(this.#learning)
    this.#companions = new LearningMemo(this.#learning)
  }

  /** Runs one file's extraction, saying what it reads as it goes, and gives what it learned. */
  async learnWhile<T>(
    extract: () => Promise<T>,
  ): Promise<{ readonly value: T; readonly facts: readonly CacheFact[] }> {
    const learned = new Learned((event) => this.#input.record(event))
    const value = await this.#learning.within(learned, extract)
    return { value, facts: learned.facts }
  }

  /**
   * Whether each fact an earlier extraction learned is still so in this workspace, and what asking
   * said, which is what the import resolver says for that extraction in this run.
   */
  async revalidate(facts: readonly CacheFact[]): Promise<Revalidated> {
    const learned = new Learned()
    const holds = await this.#learning.within(learned, async () => {
      for (const fact of facts) {
        if (!(await this.#holds(fact))) return false
      }
      return true
    })
    return { holds, events: learned.events }
  }

  remember(file: SourceFile, edges: readonly ImportEdge[]): void {
    this.#edges.prime(file.path, edges, this.#readFrom(file))
  }

  /**
   * The file at `path` a framework plugin reads beside the one being extracted, parsed afresh for
   * each reader, so each releases its own tree; null where the scan discovered no file a language
   * reads there, or could not read it. What it holds is learned as a module's content is.
   */
  async companion(path: string): Promise<OpenedCompanion | null> {
    const file = await this.#companions.get(path, () => this.#loadCompanion(path))
    const language = this.#input.router.route(path)
    if (file === null || language === null) return null
    try {
      const parsed = await language.parseFile(file)
      return { file, language, tree: parsed.tree }
    } catch (error) {
      this.#record({
        kind: "companion-unparsed",
        message: `scan: ${path}, which a framework plugin reads, did not parse: ${describeThrown(error)}`,
        once: companionReadOnce(path),
      })
      return { file, language, tree: null }
    }
  }

  async #loadCompanion(path: string): Promise<SourceFile | null> {
    const discovered = this.#files.get(path)
    if (discovered === undefined || this.#input.router.route(path) === null) {
      this.#learn({ kind: "source", path, digest: null })
      return null
    }
    let digest: string | null = null
    try {
      const file = await this.#input.loadSource(discovered)
      digest = sha256Hex(file.content)
      if (!this.#digests.has(path)) this.#digests.set(path, Promise.resolve(digest))
      return file
    } catch (error) {
      this.#record({
        kind: "log",
        level: "debug",
        message: `scan: ${path}, which a framework plugin reads, could not be read: ${describeThrown(error)}`,
        once: companionReadOnce(path),
      })
      return null
    } finally {
      this.#learn({ kind: "source", path, digest })
    }
  }

  rememberDeclarations(file: SourceFile, declarations: ModuleDeclarations): void {
    this.#declarations.prime(file.path, declarations, this.#readFrom(file))
  }

  /** What an answer read off a file the scan extracts depends on: the file's content alone. */
  #readFrom(file: SourceFile): Learned {
    const digest = sha256Hex(file.content)
    if (!this.#digests.has(file.path)) this.#digests.set(file.path, Promise.resolve(digest))
    const learned = new Learned()
    learned.learn({ kind: "source", path: file.path, digest })
    return learned
  }

  async #holds(fact: CacheFact): Promise<boolean> {
    switch (fact.kind) {
      case "source":
        return (await this.#digestOf(fact.path)) === fact.digest
      case "probe":
        return (
          this.#probe(fact.from, fact.specifier, fact.layout ?? ECMASCRIPT_MODULE_LAYOUT) ===
          fact.found
        )
      case "resolver": {
        const language = this.#languageNamed(fact.plugin)
        if (language === null) return false
        const created = this.#createdResolver(language)
        created.learned.passOn(this.#learning.sink)
        return created.created === fact.created
      }
      case "resolve":
        return sameAnswer(await this.#mappedAnswer(fact.from, fact.specifier), fact.answer)
      case "sources": {
        const language = this.#languageNamed(fact.plugin)
        if (language === null) return false
        return sameAnswer(await this.#builtSourcesAnswer(language, fact.output), fact.answer)
      }
      case "dependency":
        return this.#dependsOn(fact.from, fact.name) === fact.declared
    }
  }

  #languageNamed(plugin: string): Language | null {
    return (
      this.#input.router.languages.find((language) => language.manifest.name === plugin) ?? null
    )
  }

  /** The digest a read of the module would learn, without parsing it. */
  #digestOf(path: string): Promise<string | null> {
    let digest = this.#digests.get(path)
    if (digest === undefined) {
      const discovered = this.#files.get(path)
      digest =
        discovered === undefined || this.#input.router.route(path) === null
          ? Promise.resolve(null)
          : this.#input.loadSource(discovered).then(
              (file) => sha256Hex(file.content),
              () => null,
            )
      this.#digests.set(path, digest)
    }
    return digest
  }

  #learn(fact: CacheFact): void {
    this.#learning.sink.learn(fact)
  }

  #record(event: ExtractionEvent): void {
    this.#learning.sink.record(event)
  }

  async attach(
    file: SourceFile,
    imports: readonly ImportEdge[],
    candidates: readonly SymbolCandidate<OpaqueAstNode>[],
  ): Promise<readonly ImportEdge[]> {
    const originsByEdge = new Map<ImportEdge, PackageOrigins>()
    for (const [edge, names] of decoratorBindings(imports, candidates)) {
      const origins = new PackageOrigins(edge)
      for (const name of names) {
        const origin = await this.#packageExport(file.path, edge.source, name)
        if (origin !== null) origins.set(name, origin)
      }
      if (!origins.isEmpty) originsByEdge.set(edge, origins)
    }
    if (originsByEdge.size === 0) return imports
    return imports.map((edge) => originsByEdge.get(edge)?.onto(edge) ?? edge)
  }

  /**
   * The edges with `upstream` set on each that binds names from a workspace file: for each name,
   * what the last workspace module on its chain imports, and its origin where the chain ends at a
   * package outside the workspace, with the names known to be such a package's in `external`.
   */
  async attachUpstream(
    fromFile: string,
    imports: readonly ImportEdge[],
  ): Promise<readonly ImportEdge[]> {
    let attached: ImportEdge[] | null = null
    for (const [index, edge] of imports.entries()) {
      const names = boundNames(edge)
      if (names.length === 0) continue
      if ((await this.#upstreamTarget(fromFile, edge.source)) === "outside") {
        if (!this.#isExternal(fromFile, edge.source)) continue
        attached ??= [...imports]
        attached[index] = { ...edge, external: new Set(names) }
        continue
      }
      const upstream = new Map<string, readonly string[]>()
      const external = new Set<string>()
      const origins = new PackageOrigins(edge)
      for (const name of names) {
        const followed = await this.#upstreamOf(fromFile, edge.source, name)
        if (followed === null) continue
        upstream.set(name, followed.sources)
        if (followed.origin === null) continue
        origins.set(name, followed.origin)
        if (followed.origin.external) external.add(name)
      }
      if (upstream.size === 0) continue
      attached ??= [...imports]
      attached[index] = origins.onto({
        ...edge,
        upstream,
        ...(external.size === 0 ? {} : { external }),
      })
    }
    return attached ?? imports
  }

  /**
   * The edges with `values` or `results` set on each that binds a name a call calls, the leading
   * name of a call through a member of an import (`importedReceiver`) or of the call that made what
   * a call is made on, or that of the type a call's receiver is declared with (`receiverType`): what
   * the workspace module declaring the name holds in it, where an import of a package names that. A
   * namespace import is keyed by the member the call reads off it.
   */
  async attachValues(
    fromFile: string,
    imports: readonly ImportEdge[],
    calls: readonly CallCandidate[],
  ): Promise<readonly ImportEdge[]> {
    const wanted = new Map<ImportEdge, Set<string>>()
    for (const call of calls) {
      const reached = [
        call.importedReceiver === true ? exportReadBy(imports, toNfc(call.target)) : null,
        call.localHead === true || call.inNew ? null : exportCalledBy(imports, toNfc(call.target)),
        call.receiverType === undefined ? null : exportNamedBy(imports, toNfc(call.receiverType)),
        ...makersOf(call).flatMap((target) => [
          exportReadBy(imports, toNfc(target)),
          exportCalledBy(imports, toNfc(target)),
        ]),
      ]
      for (const read of reached) {
        if (read === null) continue
        const names = wanted.get(read.edge) ?? new Set<string>()
        names.add(read.imported)
        wanted.set(read.edge, names)
      }
    }
    if (wanted.size === 0) return imports
    const heldByEdge = new Map<ImportEdge, Pick<ImportEdge, "values" | "results">>()
    for (const [edge, names] of wanted) {
      const target = await this.#upstreamTarget(fromFile, edge.source)
      if (typeof target !== "object") continue
      const values = new Map(edge.values ?? [])
      const results = new Map(edge.results ?? [])
      for (const name of names) {
        const exported = `${target.file}\0${name}`
        const value = await this.#values.get(exported, () => this.#importedValue(target.file, name))
        if (value !== null) {
          values.set(name, value)
          continue
        }
        const result = await this.#results.get(exported, () =>
          this.#importedResult(target.file, name),
        )
        if (result !== null) results.set(name, result)
      }
      if (values.size === 0 && results.size === 0) continue
      heldByEdge.set(edge, {
        ...(values.size === 0 ? {} : { values }),
        ...(results.size === 0 ? {} : { results }),
      })
    }
    if (heldByEdge.size === 0) return imports
    return imports.map((edge) => {
      const held = heldByEdge.get(edge)
      return held === undefined ? edge : { ...edge, ...held }
    })
  }

  /**
   * For the calls whose receiver is declared with a variable the file itself declares, what the
   * variable holds, where an import of a package names that, as `attachValues` reads a variable
   * another module declares.
   */
  async receiverTypeValues(
    fromFile: string,
    imports: readonly ImportEdge[],
    values: ReadonlyMap<string, DeclaredValue>,
    calls: readonly CallCandidate[],
  ): Promise<ReadonlyMap<CallCandidate, ImportedValue>> {
    const found = new Map<CallCandidate, ImportedValue>()
    const held = new Map<string, ImportedValue | null>()
    for (const call of calls) {
      if (typeof call.receiverType !== "string") continue
      const name = toNfc(call.receiverType)
      const declared = values.get(name)
      if (declared === undefined) continue
      let value = held.get(name)
      if (value === undefined) {
        value = await this.#heldValue({ file: fromFile, edges: imports }, declared)
        held.set(name, value)
      }
      if (value !== null) found.set(call, value)
    }
    return found
  }

  async #importedValue(
    file: string,
    name: string,
    followed: Set<string> = new Set(),
  ): Promise<ImportedValue | null> {
    const state = `${file}\0${name}`
    if (followed.has(state)) return null
    followed.add(state)
    const declared = await this.#exportedDeclaration(file, name, new Set(), (declarations, own) =>
      declarations.values.get(own),
    )
    if (declared?.found === undefined) return null
    return this.#heldValue(declared.module, declared.found, followed)
  }

  async #heldValue(
    module: Pick<DeclaringModule, "file" | "edges">,
    declared: DeclaredValue,
    followed: Set<string> = new Set(),
  ): Promise<ImportedValue | null> {
    if (declared.type !== undefined) {
      const type = await this.#packageReference(module, declared.type)
      return type === null ? null : { type }
    }
    const call =
      (await this.#packageReference(module, declared.call)) ??
      (await this.#calledOnImported(module, declared.call, followed))
    if (call === null) return null
    const { args, receiverCall } = declared
    return {
      call,
      ...(args === undefined ? {} : { args }),
      ...(receiverCall === undefined ? {} : { receiverCall }),
    }
  }

  /** What a module's export holds where calling a value of its own, or one it imports, gave that. */
  async #importedResult(file: string, name: string): Promise<ImportedResult | null> {
    const declared = await this.#exportedDeclaration(file, name, new Set(), (declarations, own) =>
      declarations.values.get(own),
    )
    const written = declared?.found?.call
    if (declared === null || written === undefined) return null
    const { module, found } = declared
    const own = module.declarations.values.get(written)
    const callee = await (own === undefined
      ? this.#importedCallee(module, written)
      : this.#heldValue(module, own))
    if (callee === null) return null
    return { callee, written, ...(found?.args === undefined ? {} : { args: found.args }) }
  }

  async #importedCallee(module: DeclaringModule, written: string): Promise<ImportedValue | null> {
    const readings = readingsOfPath(module.edges, written.split("."))
    const bound = await this.#standingReading(module.file, readings)
    if (bound === null) return null
    const [name, ...members] =
      bound.imported === NAMESPACE ? bound.past : [bound.imported, ...bound.past]
    if (name === undefined || members.length > 0) return null
    const target = await this.#upstreamTarget(module.file, bound.edge.source)
    return typeof target === "object" ? this.#importedValue(target.file, name) : null
  }

  /**
   * A call on what a third module holds, named from what that is: `Sequelize.define` for
   * `sequelize.define("User", …)` beside an import of `export const sequelize = new Sequelize(url)`.
   */
  async #calledOnImported(
    module: Pick<DeclaringModule, "file" | "edges">,
    written: string,
    followed: Set<string>,
  ): Promise<PackageReference | null> {
    const readings = readingsOfPath(module.edges, written.split("."))
    const bound = await this.#standingReading(module.file, readings)
    if (bound === null) return null
    const { edge, imported, past } = bound
    const [name, ...members] = imported === NAMESPACE ? past : [imported, ...past]
    if (name === undefined || members.length === 0) return null
    const target = await this.#upstreamTarget(module.file, edge.source)
    if (typeof target !== "object") return null
    const held = await this.#importedValue(target.file, name, followed)
    if (held === null) return null
    const reference = held.type === undefined ? held.call : held.type
    return { ...reference, written: [reference.written, ...members].join(".") }
  }

  // What a name the module writes is, read through the module's import of its leading name.
  async #packageReference(
    module: Pick<DeclaringModule, "file" | "edges">,
    written: string,
  ): Promise<PackageReference | null> {
    const dot = written.indexOf(".")
    const head = dot < 0 ? written : written.slice(0, dot)
    const bound = await this.#standingReading(module.file, readingsOfPath(module.edges, [head]))
    if (bound === null) return null
    const hop = await this.#packageExport(module.file, bound.edge.source, bound.imported)
    if (hop === null) return null
    const { source, imported, external } = hop
    return { written, source, imported, ...(external ? { external } : {}) }
  }

  /**
   * For the calls whose receiver is declared with a class the workspace declares, or is one, where
   * the member called comes from: the class itself or a workspace class it extends, whose own method
   * call resolution takes, or a package's class that the last workspace class on the chain extends.
   * A class the file declares is read from `classes`, one it imports from the module that declares
   * it, and in a static member `this` is `owner` and `super` what that extends.
   */
  async receiverClasses(
    fromFile: string,
    imports: readonly ImportEdge[],
    classes: DeclaredClasses,
    calls: readonly CallCandidate[],
    owner: string | null,
  ): Promise<ReceiverClasses> {
    const members = new Set<CallCandidate>()
    const statics = new Set<CallCandidate>()
    const inherited = new Map<CallCandidate, PackageReference>()
    const module: ClassModule = { file: fromFile, edges: imports, classes }
    for (const call of calls) {
      const written = call.receiverType
      const isInstance = typeof written === "string" && written.length > 0
      const type = isInstance ? written : classCalledOn(call, owner)
      if (type === null) continue
      // A field declared with a type holds what is called, and is no method of the class.
      if (call.calleeType !== undefined) continue
      const member = toNfc(call.target.slice(call.target.lastIndexOf(".") + 1))
      const declaring =
        type === SUPERCLASS
          ? await this.#superclassMemberOwner(module, owner, member)
          : await this.#memberOwner(module, toNfc(type), member, isInstance ? "methods" : "statics")
      if (declaring === null) continue
      if (declaring !== WORKSPACE_MEMBER) inherited.set(call, declaring)
      else if (isInstance) members.add(call)
      else statics.add(call)
    }
    return { members, statics, inherited }
  }

  /**
   * By method, the workspace classes the file declares or imports whose instances have it, their
   * own or that of a workspace class they extend, under the names the file has for them.
   */
  async classesByMethod(
    fromFile: string,
    imports: readonly ImportEdge[],
    classes: DeclaredClasses,
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    const byMethod = new Map<string, string[]>()
    const add = (name: string, methods: ReadonlySet<string>): void => {
      for (const method of methods) byMethod.set(method, [...(byMethod.get(method) ?? []), name])
    }
    for (const name of classes.keys()) {
      add(name, await this.#instanceMethodsOf({ file: fromFile, edges: imports, classes }, name))
    }
    for (const edge of imports) {
      if (edge.dynamic || edge.symbols === "*") continue
      const target = await this.#upstreamTarget(fromFile, edge.source)
      if (typeof target !== "object") continue
      for (const raw of edge.symbols) {
        const { imported, local } = splitAliasedImportName(raw)
        const methods = await this.#instanceMethods.get(`${target.file}\0${imported}`, async () => {
          const declared = await this.#exportedClass(target.file, imported, new Set())
          return declared === null ? NO_METHODS : this.#withInherited(declared, new Set())
        })
        add(local, methods)
      }
    }
    return byMethod
  }

  async #instanceMethodsOf(
    module: ClassModule,
    type: string,
    visited: Set<string> = new Set(),
  ): Promise<ReadonlySet<string>> {
    const state = `${module.file}\0${type}\0extends`
    if (visited.has(state)) return NO_METHODS
    visited.add(state)
    const declared = await this.#classNamed(module, type, visited)
    return declared === null ? NO_METHODS : this.#withInherited(declared, visited)
  }

  async #withInherited(
    { module, shape }: ClassReading,
    visited: Set<string>,
  ): Promise<ReadonlySet<string>> {
    if (shape.superclass === undefined) return shape.methods
    const inherited = await this.#instanceMethodsOf(module, shape.superclass, visited)
    return new Set([...shape.methods, ...inherited])
  }

  /**
   * For the calls whose receiver, or the name it is a member of, is declared with a name the
   * workspace declares, what it is declared as.
   */
  async receiverTypeDeclarations(
    fromFile: string,
    imports: readonly ImportEdge[],
    types: ReadonlyMap<string, TypeDeclaration>,
    calls: readonly CallCandidate[],
  ): Promise<ReadonlyMap<CallCandidate, ReceiverTypeDeclarations>> {
    const found = new Map<CallCandidate, ReceiverTypeDeclarations>()
    const known = new Map<string, TypeDeclaration | null>()
    const declaredAs = async (written: unknown): Promise<TypeDeclaration | null> => {
      if (typeof written !== "string" || written.length === 0) return null
      const name = toNfc(written)
      let declared = known.get(name)
      if (declared === undefined) {
        declared = await this.#typeNamed({ file: fromFile, edges: imports, types }, name)
        known.set(name, declared)
      }
      return declared
    }
    for (const call of calls) {
      const type = await declaredAs(call.receiverType)
      const rootType = await declaredAs(call.receiverRootType)
      if (type === null && rootType === null) continue
      found.set(call, {
        ...(type === null ? {} : { receiverTypeDeclaration: type }),
        ...(rootType === null ? {} : { receiverRootTypeDeclaration: rootType }),
      })
    }
    return found
  }

  /**
   * The calls through a member of a module or of an object that call what the workspace declares by
   * the path they write: `billing.charge()` beside `import * as billing from "./billing"`, or an
   * import of an object that holds a `charge` of its own or its class's. A path the file's own
   * declarations start is read from `functions`.
   */
  async workspaceMembers(
    fromFile: string,
    imports: readonly ImportEdge[],
    declarations: ModuleDeclarations,
    calls: readonly CallCandidate[],
  ): Promise<ReadonlySet<CallCandidate>> {
    const members = new Set<CallCandidate>()
    const module: DeclaringModule = { file: fromFile, edges: imports, declarations }
    for (const call of calls) {
      if (call.localHead === true || call.dynamicReceiver === true || call.inNew) continue
      if (call.receiverCall !== undefined || call.receiverType !== undefined) continue
      const path = toNfc(call.target).split(".")
      if (path.length > 1 && (await this.#leadsToDeclared(module, path, new Set()))) {
        members.add(call)
      }
    }
    return members
  }

  /**
   * Whether the value a path a module writes leads to is one the workspace declares by it.
   * `followed` holds the members of objects on the way there, which two may give one another.
   */
  async #leadsToDeclared(
    module: DeclaringModule,
    path: readonly string[],
    followed: Set<string>,
  ): Promise<boolean> {
    const bound = await this.#standingReading(module.file, readingsOfPath(module.edges, path))
    if (bound === null) return this.#declaresPath(module, path, followed)
    const { edge, imported, past } = bound
    const target = await this.#upstreamTarget(module.file, edge.source)
    if (typeof target !== "object") return false
    const names = imported === NAMESPACE ? past : [imported, ...past]
    // On the way from an object it may stop at a member followed already, and answers for no other.
    if (followed.size > 0) return this.#exportsPath(target.file, names, followed)
    return this.#members.get([target.file, ...names].join("\0"), () =>
      this.#exportsPath(target.file, names, new Set()),
    )
  }

  async #exportsPath(
    file: string,
    [exported, ...members]: readonly string[],
    followed: Set<string>,
  ): Promise<boolean> {
    if (exported === undefined) return false
    const edges = await this.#edges.get(file, () => this.#readEdges(file))
    const whole = await this.#standingReexport(file, edges, exported)
    if (whole?.imported === NAMESPACE) {
      const target = await this.#upstreamTarget(file, whole.source)
      return typeof target === "object" && this.#exportsPath(target.file, members, followed)
    }
    const declared = await this.#exportedDeclaration(file, exported, new Set(), (module, own) =>
      module.declared.has(own) || module.functions.has(own) ? own : undefined,
    )
    if (declared === null) return false
    const { module, found: own } = declared
    if (own !== undefined) {
      return members.length === 0 || this.#declaresPath(module, [own, ...members], followed)
    }
    // An export of a module that assigns them all at once is a member of what it assigns.
    const assigned = module.declarations.exports.get(EXPORT_ASSIGNMENT_NAME)
    const path = [assigned ?? EXPORT_ASSIGNMENT_NAME, exported, ...members]
    return this.#declaresPath(module, path, followed)
  }

  /** `#leadsToDeclared` for a path that starts at a name the module declares itself. */
  async #declaresPath(
    module: DeclaringModule,
    path: readonly string[],
    followed: Set<string>,
  ): Promise<boolean> {
    const { classes, declared, functions, values } = module.declarations
    const [own = "", member, ...deeper] = path
    if (member === undefined) return declared.has(own)
    if (functions.has(path.join("."))) return true
    if (deeper.length === 0) {
      if (classes.get(own)?.statics.has(member) === true) return true
      const type = values.get(own)?.type
      const holder = { file: module.file, edges: module.edges, classes }
      if (type !== undefined)
        return (await this.#memberOwner(holder, type, member, "methods")) === WORKSPACE_MEMBER
    }
    return this.#holdsDeclared(module, path, followed)
  }

  /** `#declaresPath` through a member an object literal gives a name: `{ create: createUser }`. */
  async #holdsDeclared(
    module: DeclaringModule,
    [own = "", ...members]: readonly string[],
    followed: Set<string>,
  ): Promise<boolean> {
    const object = module.declarations.objects.get(own)
    if (object === undefined) return false
    for (let length = members.length; length > 0; length--) {
      const member = members.slice(0, length).join(".")
      const held = object.get(member)
      if (held === undefined) continue
      const state = [module.file, own, member].join("\0")
      if (followed.has(state)) return false
      const path = [...held.split("."), ...members.slice(length)]
      return this.#leadsToDeclared(module, path, followed.add(state))
    }
    return false
  }

  async #typeNamed(module: TypeModule, name: string): Promise<TypeDeclaration | null> {
    const path = name.split(".")
    const [head = name, ...members] = path
    const own = module.types.get(head)
    const bound = await this.#standingReading(module.file, readingsOfPath(module.edges, path))
    // A variable a `require()` initializes is declared by the file and bound by an import alike.
    if (bound === null || (own !== undefined && own !== "value")) return memberOfType(own, members)
    const [imported = EXPORT_ASSIGNMENT_NAME, ...past] =
      bound.imported === NAMESPACE ? bound.past : [bound.imported, ...bound.past]
    const target = await this.#upstreamTarget(module.file, bound.edge.source)
    if (typeof target !== "object") return null
    const declared = await this.#exportedDeclaration(
      target.file,
      imported,
      new Set(),
      (declarations, declaredName) => declarations.types.get(declaredName),
    )
    if (declared === null) return null
    return memberOfType(declared.found ?? "value", past)
  }

  async #memberOwner(
    module: ClassModule,
    type: string,
    member: string,
    among: "methods" | "statics",
    visited: Set<string> = new Set(),
  ): Promise<MemberOwner> {
    const state = `${module.file}\0${type}\0extends`
    if (visited.has(state)) return null
    visited.add(state)
    const declared = await this.#classNamed(module, type, visited)
    if (declared === null) return null
    if (declared.shape[among].has(member)) return WORKSPACE_MEMBER
    if (among === "methods" && declared.shape.fields.has(member)) return null
    return this.#inheritedMemberOwner(declared, member, among, visited)
  }

  async #superclassMemberOwner(
    module: ClassModule,
    owner: string | null,
    member: string,
  ): Promise<MemberOwner> {
    const visited = new Set<string>()
    const declared = owner === null ? null : await this.#classNamed(module, owner, visited)
    if (declared === null) return null
    return this.#inheritedMemberOwner(declared, member, "statics", visited)
  }

  async #inheritedMemberOwner(
    { module, shape: { superclass } }: ClassReading,
    member: string,
    among: "methods" | "statics",
    visited: Set<string>,
  ): Promise<MemberOwner> {
    if (superclass === undefined) return null
    // A superclass no workspace module declares is read as the module extending it imports it.
    return (
      (await this.#memberOwner(module, superclass, member, among, visited)) ??
      (await this.#packageReference(module, superclass))
    )
  }

  // The class a name the module binds is: its own, or the one an import of it leads to.
  async #classNamed(
    module: ClassModule,
    name: string,
    visited: Set<string>,
  ): Promise<ClassReading | null> {
    const own = module.classes.get(name)
    if (own !== undefined) return { module, shape: own }
    const bound = await this.#standingReading(
      module.file,
      readingsOfPath(module.edges, name.split(".")),
    )
    const hop = bound === null ? null : hopOfReading(bound)
    if (hop === null) return null
    const target = await this.#upstreamTarget(module.file, hop.source)
    if (typeof target !== "object") return null
    return this.#exportedClass(target.file, hop.imported, visited)
  }

  async #exportedClass(
    file: string,
    name: string,
    visited: Set<string>,
  ): Promise<ClassReading | null> {
    const declared = await this.#exportedDeclaration(file, name, visited, (declarations, own) =>
      declarations.classes.get(own),
    )
    if (declared?.found === undefined) return null
    const { module, found } = declared
    return {
      module: { file: module.file, edges: module.edges, classes: module.declarations.classes },
      shape: found,
    }
  }

  // Where the module's exports of a name lead, and the declaration `pick` finds for it there. Null
  // where that is no workspace module, or none the scan can tell.
  async #exportedDeclaration<T>(
    file: string,
    name: string,
    visited: Set<string>,
    pick: (declarations: ModuleDeclarations, declared: string) => T | undefined,
  ): Promise<{ readonly module: DeclaringModule; readonly found: T | undefined } | null> {
    const state = `${file}\0${name}`
    if (visited.has(state)) return null
    visited.add(state)
    const declarations = await this.#declarationsOf(file)
    const edges = await this.#edges.get(file, () => this.#readEdges(file))
    if (this.#unreadable.has(file)) return null
    const ending = {
      module: { file, edges, declarations },
      found: pick(declarations, declarations.exports.get(name) ?? name),
    }
    if (ending.found !== undefined) return ending
    const hop = await this.#standingReexport(file, edges, name)
    if (hop !== null) {
      const target = await this.#upstreamTarget(file, hop.source)
      if (typeof target !== "object") return null
      // A module re-exported whole is a declaration only as the value its `export =` makes it.
      const imported = hop.imported === NAMESPACE ? EXPORT_ASSIGNMENT_NAME : hop.imported
      return this.#exportedDeclaration(target.file, imported, visited, pick)
    }
    // The default export of a module that writes `export =` is that value, as `esModuleInterop` has it.
    if (name === DEFAULT_EXPORT_NAME) {
      return this.#exportedDeclaration(file, EXPORT_ASSIGNMENT_NAME, visited, pick)
    }
    if (name === EXPORT_ASSIGNMENT_NAME) return ending
    const passedOn = edges.filter((edge) => edge.reexportsAll === true)
    for (const edge of passedOn) {
      const target = await this.#upstreamTarget(file, edge.source)
      if (typeof target !== "object") continue
      const reached = await this.#exportedDeclaration(target.file, name, visited, pick)
      if (reached?.found !== undefined) return reached
    }
    return passedOn.length === 0 ? ending : null
  }

  /**
   * The edges with each statement's two readings of a name (`ImportEdge`) settled on the one that
   * holds: the submodule's edge left out where the named one stands, the name taken off the named
   * edge where the submodule's does. So a plugin finds one binding of each name.
   */
  async settleReadings(
    fromFile: string,
    imports: readonly ImportEdge[],
  ): Promise<readonly ImportEdge[]> {
    const dropped = new Set<ImportEdge>()
    const unbound = new Map<ImportEdge, Set<string>>()
    for (const whole of imports) {
      const local = whole.namespaceBinding
      if (whole.symbols !== "*" || local === undefined) continue
      const [named, submodule] = readingsOfPath(imports, [local])
      if (named === undefined || submodule?.edge !== whole) continue
      if (await this.#submoduleStands(fromFile, named, whole)) {
        const locals = unbound.get(named.edge) ?? new Set<string>()
        locals.add(local)
        unbound.set(named.edge, locals)
      } else {
        dropped.add(whole)
      }
    }
    if (dropped.size === 0 && unbound.size === 0) return imports
    return imports.flatMap((edge) => {
      if (dropped.has(edge)) return []
      const locals = unbound.get(edge)
      return [locals === undefined ? edge : withoutBindings(edge, locals)]
    })
  }

  // The reading that holds of a statement's two, or the one reading there is.
  async #standingReading(
    fromFile: string,
    readings: readonly BoundPath[],
  ): Promise<BoundPath | null> {
    const [named, submodule] = readings
    if (named === undefined || submodule === undefined) return named ?? null
    return (await this.#submoduleStands(fromFile, named, submodule.edge)) ? submodule : named
  }

  async #standingReexport(
    file: string,
    edges: readonly ImportEdge[],
    name: string,
  ): Promise<Hop | null> {
    const [named, submodule] = reexportReadingsOf(edges, name)
    if (named === undefined || submodule === undefined) return named?.hop ?? null
    const reading = { edge: named.edge, imported: named.hop.imported, past: [] }
    return (await this.#submoduleStands(file, reading, submodule.edge)) ? submodule.hop : named.hop
  }

  // The submodule is the name where it is a workspace module and the named import reaches no
  // declaration of it, as call resolution weighs the two readings.
  async #submoduleStands(
    fromFile: string,
    named: Pick<BoundPath, "edge" | "imported">,
    whole: ImportEdge,
  ): Promise<boolean> {
    if (typeof (await this.#upstreamTarget(fromFile, whole.source)) !== "object") return false
    const module = await this.#upstreamTarget(fromFile, named.edge.source)
    if (module === "fault") return false
    if (module === "outside") return true
    return !(await this.#reachesDeclaration(module.file, named.imported, new Set()))
  }

  // Whether the module declares the name, or re-exports it from anywhere: an answer to what the name
  // is, though one a package holds.
  async #reachesDeclaration(file: string, name: string, visited: Set<string>): Promise<boolean> {
    const state = `${file}\0${name}`
    if (visited.has(state)) return false
    visited.add(state)
    const declarations = await this.#declarationsOf(file)
    if (declarations.exports.has(name) || declarations.declared.has(name)) return true
    const edges = await this.#edges.get(file, () => this.#readEdges(file))
    for (const { hop } of reexportReadingsOf(edges, name)) {
      if (hop.imported === NAMESPACE) return true
      const target = await this.#upstreamTarget(file, hop.source)
      if (typeof target !== "object") return true
      if (await this.#reachesDeclaration(target.file, hop.imported, visited)) return true
    }
    for (const edge of edges) {
      if (edge.reexportsAll !== true) continue
      const target = await this.#upstreamTarget(file, edge.source)
      if (typeof target !== "object") return true
      if (await this.#reachesDeclaration(target.file, name, visited)) return true
    }
    return false
  }

  // Asked for before the module's edges wherever both are wanted, so one parse gives both.
  #declarationsOf(file: string): Promise<ModuleDeclarations> {
    return this.#declarations.get(file, async () => {
      const read = await this.#read(file, true)
      return (
        read.declarations ?? (await this.#readModule(file, true)).declarations ?? NO_DECLARATIONS
      )
    })
  }

  #read(path: string, withDeclarations: boolean): Promise<ModuleRead> {
    return this.#reads.get(path, () => this.#readModule(path, withDeclarations))
  }

  async #readModule(path: string, withDeclarations: boolean): Promise<ModuleRead> {
    const discovered = this.#files.get(path)
    const language = this.#input.router.route(path)
    if (discovered === undefined || language === null) {
      this.#learn({ kind: "source", path, digest: null })
      return this.#unread(path)
    }
    const once = edgesReadOnce(path)
    let digest: string | null = null
    try {
      const file = await this.#input.loadSource(discovered)
      digest = sha256Hex(file.content)
      if (!this.#digests.has(path)) this.#digests.set(path, Promise.resolve(digest))
      const parsed = await language.parseFile(file)
      const edges = normalizeImportEdges(parsed.imports, language.manifest.name)
      // The file's own turn in the scan withdraws it for the fault.
      if (!Array.isArray(edges)) throw new TypeError(edges.message)
      if (parsed.tree === null) return { edges, declarations: NO_DECLARATIONS }
      // A barrel is asked what it exports itself before what its `export *` targets do.
      const wanted = withDeclarations || edges.some((edge) => edge.reexportsAll === true)
      try {
        return {
          edges,
          declarations: wanted ? this.#extractDeclarations(language, parsed.tree, file) : null,
        }
      } finally {
        const failures: TreeReleaseFailure[] = []
        releaseParsedTree(language, parsed.tree, file, failures)
        for (const failure of failures) {
          this.#record({ kind: "tree-release-failure", failure, once })
        }
      }
    } catch (error) {
      // The file's own turn in the scan reports the fault; here it only ends the chain.
      this.#record({
        kind: "log",
        level: "debug",
        message: `scan/import-origins: ${path} gave no import edges: ${describeThrown(error)}`,
        once,
      })
      return this.#unread(path)
    } finally {
      this.#learn({ kind: "source", path, digest })
    }
  }

  #extractDeclarations(language: Language, tree: unknown, file: SourceFile): ModuleDeclarations {
    const ctx = this.#input.declarations
    if (ctx === undefined) return NO_DECLARATIONS
    const candidates = normalizeCandidates(
      language.extractSymbols(tree, { file, ...ctx }),
      language.manifest.name,
    )
    return Array.isArray(candidates) ? moduleDeclarations(candidates) : NO_DECLARATIONS
  }

  #unread(path: string): ModuleRead {
    this.#unreadable.add(path)
    return { edges: null, declarations: NO_DECLARATIONS }
  }

  /** `null` where the edge's own module is outside the workspace, which its specifier says. */
  async #upstreamOf(fromFile: string, specifier: string, name: string): Promise<Upstream | null> {
    const first = await this.#upstreamTarget(fromFile, specifier)
    if (typeof first !== "object") return null
    const followed = await this.#declaringImports(first.file, name, true, new Set())
    return followed === "absent" ? null : followed
  }

  /**
   * `asserted` where an import or a named re-export says the module exports the name, so a name its
   * declarations do not show is taken to be declared there all the same. An `export *` target makes
   * no such claim, and one that shows no such name is `absent`.
   */
  async #declaringImports(
    file: string,
    name: string,
    asserted: boolean,
    visited: Set<string>,
  ): Promise<Followed> {
    const state = `${file}\0${name}`
    // An `export *` back into a module already on the path passes on nothing new.
    if (visited.has(state)) return asserted ? null : "absent"
    visited.add(state)
    // An `export *` target is asked what it exports.
    if (!asserted) await this.#declarationsOf(file)
    const edges = await this.#edges.get(file, () => this.#readEdges(file))
    if (this.#unreadable.has(file)) return null
    const own = this.#sourcesOf(file, edges)
    if (name !== NAMESPACE) {
      const hop = await this.#standingReexport(file, edges, name)
      if (hop !== null) {
        const target = await this.#upstreamTarget(file, hop.source)
        if (target === "fault") return null
        if (target === "outside") {
          return { sources: own, origin: this.#packageExportOf(file, hop) }
        }
        if (hop.imported === NAMESPACE) return { sources: own, origin: null }
        return this.#declaringImports(target.file, hop.imported, true, visited)
      }
    }
    if (name === NAMESPACE || name === DEFAULT_EXPORT_NAME) return { sources: own, origin: null }
    const barrel = edges.some((edge) => edge.reexportsAll === true)
    if (asserted && !barrel) return { sources: own, origin: null }
    if ((await this.#declarationsOf(file)).exports.has(name)) return { sources: own, origin: null }
    // `export *` passes on only what a target exports, so the name is the target's that has it.
    const found: Upstream[] = []
    let fromPackage = false
    let unknown = false
    for (const edge of edges) {
      if (edge.reexportsAll !== true) continue
      const target = await this.#upstreamTarget(file, edge.source)
      if (target === "outside") fromPackage = true
      else if (target === "fault") unknown = true
      else {
        const reached = await this.#declaringImports(target.file, name, false, visited)
        if (reached === null) unknown = true
        else if (reached !== "absent") found.push(reached)
      }
    }
    if (found.length > 0) return joinedUpstream(found)
    // A target that could not be read may be the one that exports the name.
    if (unknown) return null
    // A package's `export *` is not read and may pass the name on, so the module's own imports stand.
    return asserted || fromPackage ? { sources: own, origin: null } : "absent"
  }

  #sourcesOf(file: string, edges: readonly ImportEdge[]): readonly string[] {
    let sources = this.#sources.get(file)
    if (sources === undefined) {
      sources = [...new Set(edges.map((edge) => edge.source))].sort(compareCodeUnit)
      this.#sources.set(file, sources)
    }
    return sources
  }

  // A workspace package's name leads into the package here, as call resolution follows it.
  #upstreamTarget(fromFile: string, specifier: string): Promise<Target> {
    return this.#upstreamTargets.get(`${fromFile}\0${specifier}`, async () => {
      const target = await this.#targets.get(`${fromFile}\0${specifier}`, () =>
        this.#resolveTarget(fromFile, specifier),
      )
      if (target !== "outside" || isRelativeSpecifier(specifier)) return target
      const { paths, guessed } = await this.#packageMapping(fromFile, specifier)
      for (const path of [...paths, ...guessed]) {
        const found = this.#probe("", path, this.#input.router.layoutOf(fromFile))
        if (found !== null) return { file: found }
      }
      return target
    })
  }

  /**
   * What the file's language maps each bare specifier it imports, written without its query, to,
   * then, for a workspace package's name, the files its manifest names, which the language looks
   * up last, and the sources of those the scan did not read.
   */
  async mapSpecifiers(
    fromFile: string,
    imports: readonly ImportEdge[],
  ): Promise<readonly SpecifierPaths[]> {
    const out: SpecifierPaths[] = []
    const asked = new Set<string>()
    for (const { source } of imports) {
      const specifier = withoutQuery(source)
      if (isRelativeSpecifier(specifier) || asked.has(specifier)) continue
      asked.add(specifier)
      const mapped = await this.#mappedPaths(fromFile, specifier)
      const own = await this.#packageMapping(fromFile, specifier)
      const paths = [...(mapped === "fault" ? [] : mapped), ...own.paths]
      if (paths.length === 0 && own.guessed.length === 0) continue
      out.push([specifier, own.guessed.length === 0 ? { paths } : { paths, guessed: own.guessed }])
    }
    return out
  }

  /** The package a name an import takes leads to through re-exports, and the name it exports there. */
  async #packageExport(
    fromFile: string,
    specifier: string,
    name: string,
  ): Promise<PackageExport | null> {
    const visited = new Set<string>()
    let hop: Hop = { source: specifier, imported: name }
    let from = fromFile
    for (;;) {
      const source = hop.source
      const key = `${from}\0${source}`
      const target = await this.#targets.get(key, () => this.#resolveTarget(from, source))
      if (target === "fault") return null
      if (target === "outside") return this.#packageExportOf(from, hop)
      // A namespace of a workspace module: which member the decorator reads is not carried here.
      if (hop.imported === NAMESPACE) return null
      const state = `${target.file}\0${hop.imported}`
      if (visited.has(state)) return null
      visited.add(state)
      const file = target.file
      const edges = await this.#edges.get(file, () => this.#readEdges(file))
      const next = await this.#standingReexport(file, edges, hop.imported)
      if (next === null) return null
      from = file
      hop = next
    }
  }

  /**
   * For a workspace package's name, the files its manifest names, then the sources the language's
   * build config compiles those the scan did not read from, and the guesses at their sources.
   */
  #packageMapping(fromFile: string, specifier: string): Promise<Required<MappedSpecifier>> {
    const language = this.#input.router.route(fromFile)
    const languageKey = language?.manifest.name ?? ""
    return this.#packageMappings.get(`${languageKey}\0${specifier}`, async () => {
      const layout = this.#input.router.layoutOf(fromFile)
      const name = namesWorkspacePackages(layout) ? packageName(specifier) : null
      const pkg = name === null ? null : this.#workspacePackages.get(name)
      if (pkg == null) return NO_PACKAGE_MAPPING
      const outputs = packageEntryPaths(pkg, specifier)
      const built = outputs.filter((output) => this.#probe("", output, layout) === null)
      const sources: string[] = []
      for (const output of built) sources.push(...(await this.#builtSourcesOf(language, output)))
      return {
        paths: [...new Set([...outputs, ...sources])],
        guessed: [...new Set(built.flatMap((output) => builtOutputGuesses(pkg.root, output)))],
      }
    })
  }

  async #builtSourcesOf(language: Language | null, output: string): Promise<readonly string[]> {
    if (language === null) return []
    const answer = await this.#builtSourcesAnswer(language, output)
    return "fault" in answer ? [] : answer
  }

  #builtSourcesAnswer(language: Language, output: string): Promise<ResolverAnswer> {
    const plugin = language.manifest.name
    return this.#builtSources.get(`${plugin}\0${output}`, async () => {
      const answer = await this.#askForSources(language, output)
      this.#learn({ kind: "sources", plugin, output, answer })
      return answer
    })
  }

  async #askForSources(language: Language, output: string): Promise<ResolverAnswer> {
    const plugin = language.manifest.name
    const resolver = this.#resolverFor(language)
    if (resolver === "none" || resolver === "fault") return []
    if (typeof resolver.sourcesOf !== "function") return []
    try {
      const paths: unknown = await resolver.sourcesOf(output)
      if (!Array.isArray(paths)) {
        throw new TypeError(`expected a list of paths, got ${describeJsonType(paths)}`)
      }
      return paths.filter((path): path is string => typeof path === "string").map(toNfc)
    } catch (error) {
      return {
        fault: this.#fault(
          language,
          `its import resolver threw on the sources of ${output}`,
          error,
          sourcesReadOnce(plugin, output),
        ),
      }
    }
  }

  /** `null` for a hop that leads out of the workspace by a name no package outside it goes by. */
  #packageExportOf(file: string, hop: Hop): PackageExport | null {
    if (!this.#isForeign(file, hop.source)) return null
    return { ...hop, external: this.#isExternal(file, hop.source) }
  }

  /** Whether a specifier no workspace file answers names a package the file is known to import. */
  #isExternal(file: string, specifier: string): boolean {
    if (!this.#isForeign(file, specifier)) return false
    if (!namesWorkspacePackages(this.#input.router.layoutOf(file))) return false
    if (isBuiltin(specifier)) return true
    const name = packageName(specifier)
    if (name === null) return false
    const declared = this.#dependsOn(file, name)
    this.#learn({ kind: "dependency", from: file, name, declared })
    return declared
  }

  // An origin names a package outside the workspace, so a workspace package's name ends the chain.
  #isForeign(fromFile: string, specifier: string): boolean {
    if (isRelativeSpecifier(specifier)) return false
    if (!namesWorkspacePackages(this.#input.router.layoutOf(fromFile))) return true
    const name = packageName(specifier)
    return name !== null && !this.#workspacePackages.has(name)
  }

  async #resolveTarget(fromFile: string, specifier: string): Promise<Target> {
    const layout = this.#input.router.layoutOf(fromFile)
    if (isRelativeSpecifier(specifier)) {
      return this.#fileOrOutside(dirname(fromFile), specifier, layout)
    }
    const paths = await this.#mappedPaths(fromFile, specifier)
    if (paths === "fault") return "fault"
    for (const path of paths) {
      const found = this.#probe("", path, layout)
      if (found !== null) return { file: found }
    }
    return "outside"
  }

  async #mappedPaths(fromFile: string, specifier: string): Promise<readonly string[] | "fault"> {
    const answer = await this.#mappedAnswer(fromFile, specifier)
    return "fault" in answer ? "fault" : answer
  }

  #mappedAnswer(fromFile: string, specifier: string): Promise<ResolverAnswer> {
    return this.#mapped.get(`${fromFile}\0${specifier}`, async () => {
      const answer = await this.#askToResolve(fromFile, specifier)
      this.#learn({ kind: "resolve", from: fromFile, specifier, answer })
      return answer
    })
  }

  async #askToResolve(fromFile: string, specifier: string): Promise<ResolverAnswer> {
    const language = this.#input.router.route(fromFile)
    if (language === null) return []
    const resolver = this.#resolverFor(language)
    if (resolver === "none") return []
    // Creating the resolver said why, once for the run; this file's answer is that it has none.
    if (resolver === "fault") return { fault: "" }
    try {
      const paths: unknown = await resolver.resolve(specifier, fromFile)
      if (!Array.isArray(paths)) {
        throw new TypeError(`expected a list of paths, got ${describeJsonType(paths)}`)
      }
      return paths.filter((path): path is string => typeof path === "string").map(toNfc)
    } catch (error) {
      return {
        fault: this.#fault(
          language,
          `its import resolver threw on "${specifier}" in ${fromFile}`,
          error,
          targetResolvedOnce(fromFile, specifier),
        ),
      }
    }
  }

  #fileOrOutside(fromDirectory: string, specifier: string, layout: ModuleLayout): Target {
    const found = this.#probe(fromDirectory, specifier, layout)
    return found === null ? "outside" : { file: found }
  }

  #resolverFor(language: Language): ImportResolver | "none" | "fault" {
    const created = this.#createdResolver(language)
    created.learned.passOn(this.#learning.sink)
    return created.resolver
  }

  #createdResolver(language: Language): CreatedResolver {
    let created = this.#resolvers.get(language)
    if (created === undefined) {
      const learned = new Learned()
      const resolver = this.#learning.within(learned, () => this.#createResolver(language))
      const outcome = typeof resolver === "string" ? resolver : "created"
      created = {
        resolver,
        created: JSON.stringify([outcome, learned.events]),
        learned,
      }
      learned.learn({ kind: "resolver", plugin: language.manifest.name, created: created.created })
      this.#resolvers.set(language, created)
    }
    return created
  }

  #createResolver(language: Language): ImportResolver | "none" | "fault" {
    if (typeof language.createImportResolver !== "function") return "none"
    const plugin = language.manifest.name
    const once = resolverCreatedOnce(plugin)
    let created: unknown
    try {
      created = language.createImportResolver({
        workspaceRoot: this.#input.workspaceRoot,
        respectGitignore: this.#input.respectGitignore,
        configIgnore: this.#input.configIgnore,
        ...(this.#input.installedRoot === undefined
          ? {}
          : { installedRoot: this.#input.installedRoot }),
        log: eventLogger((level, message, meta) =>
          this.#record({
            kind: "resolver-log",
            plugin,
            level,
            message,
            ...(meta === undefined ? {} : { meta }),
          }),
        ),
      })
    } catch (error) {
      this.#fault(language, "creating its import resolver threw", error, once)
      return "fault"
    }
    if (isImportResolver(created)) return created
    this.#fault(
      language,
      "createImportResolver returned no resolver",
      new TypeError(`expected an object with a resolve method, got ${describeJsonType(created)}`),
      once,
    )
    return "fault"
  }

  #probe(fromDirectory: string, specifier: string, layout: ModuleLayout): string | null {
    const found = resolveRelativeSpecifier({
      fromDirectory,
      specifier,
      layout,
      knownFiles: this.#knownFiles,
    })
    this.#learn({
      kind: "probe",
      from: fromDirectory,
      specifier,
      ...(layout === ECMASCRIPT_MODULE_LAYOUT ? {} : { layout }),
      found,
    })
    return found
  }

  // What the names a module exports hold is asked for of nearly every module a file imports from.
  async #readEdges(path: string): Promise<readonly ImportEdge[]> {
    return (await this.#read(path, this.#input.readsImportedValues)).edges ?? []
  }

  /** Says the fault, and gives what it said. */
  #fault(language: Language, what: string, error: unknown, once: string): string {
    const plugin = language.manifest.name
    const message = `Plugin ${plugin}: ${what}: ${describeThrown(error)}.`
    this.#record({ kind: "resolver-fault", plugin, message, once })
    return message
  }
}

function sameAnswer(a: ResolverAnswer, b: ResolverAnswer): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function isImportResolver(value: unknown): value is ImportResolver {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { resolve?: unknown }).resolve === "function"
  )
}

function decoratorBindings(
  imports: readonly ImportEdge[],
  candidates: readonly SymbolCandidate<OpaqueAstNode>[],
): Map<ImportEdge, Set<string>> {
  const wanted = new Map<ImportEdge, Set<string>>()
  const want = (edge: ImportEdge, name: string): void => {
    const names = wanted.get(edge)
    if (names === undefined) wanted.set(edge, new Set([name]))
    else names.add(name)
  }
  for (const candidate of candidates) {
    for (const decorator of candidate.decorators) {
      const { head } = decoratorReference(decorator)
      // A decorator written as a bare name reads nothing off a module bound whole.
      const path =
        decorator.qualifier === undefined ? [] : [...decorator.qualifier.split("."), decorator.name]
      for (const edge of imports) {
        if (edge.dynamic) continue
        if (edge.symbols === "*") {
          const [read] = pastNamespaceBinding(edge, path) ?? []
          if (read !== undefined) want(edge, read)
          continue
        }
        for (const raw of edge.symbols) {
          const binding = splitAliasedImportName(raw)
          if (binding.local === head) want(edge, binding.imported)
        }
      }
    }
  }
  return wanted
}

/** Where a member called comes from: a workspace class's own, or the package class it is inherited from. */
type MemberOwner = typeof WORKSPACE_MEMBER | PackageReference | null

const WORKSPACE_MEMBER = "workspace"

interface ClassModule {
  readonly file: string
  readonly edges: readonly ImportEdge[]
  readonly classes: DeclaredClasses
}

interface ClassReading {
  readonly module: ClassModule
  readonly shape: DeclaredClass
}

const NO_METHODS: ReadonlySet<string> = new Set()

interface TypeModule {
  readonly file: string
  readonly edges: readonly ImportEdge[]
  readonly types: ReadonlyMap<string, TypeDeclaration>
}

interface DeclaringModule {
  readonly file: string
  readonly edges: readonly ImportEdge[]
  readonly declarations: ModuleDeclarations
}

const NO_DECLARATIONS: ModuleDeclarations = {
  classes: new Map(),
  functions: new Set(),
  values: new Map(),
  objects: new Map(),
  exports: new Map(),
  declared: new Set(),
  types: new Map(),
}

// `new` calls a function as it does a class. A namespace is no type: the types it holds are.
const TYPE_DECLARATIONS: ReadonlyMap<SymbolKind, TypeDeclaration> = new Map([
  ["class", "class"],
  ["function", "class"],
  ["interface", "type"],
  ["type", "type"],
  ["enum", "type"],
  ["const", "value"],
  ["variable", "value"],
])

// A member of a variable is a value as well; one of a class or a type is not read.
function memberOfType(
  declared: TypeDeclaration | undefined,
  members: readonly string[],
): TypeDeclaration | null {
  return members.length === 0 || declared === "value" ? (declared ?? null) : null
}

/** What the candidates of one module declare at its top level. */
export function moduleDeclarations(
  candidates: readonly SymbolCandidate<OpaqueAstNode>[],
): ModuleDeclarations {
  const methods = new Map<string, Set<string>>()
  const classes = new Map<string, DeclaredClass>()
  const functions = new Set<string>()
  const objects = new Map<string, ReadonlyMap<string, string>>()
  const instanceMethods = new Set<string>()
  const exports = new Map<string, string>()
  const values = new Map<string, DeclaredValue>()
  const declared = new Set<string>()
  const types = new Map<string, TypeDeclaration>()
  const statics = new Map<string, Set<string>>()
  const membersOf = (owner: string, by: Map<string, Set<string>>): Set<string> => {
    const own = by.get(owner) ?? new Set<string>()
    by.set(owner, own)
    return own
  }
  for (const candidate of candidates) {
    const name = toNfc(candidate.name)
    const [owner = name, member, ...deeper] = name.split(memberSeparator("static"))
    if (member !== undefined && deeper.length === 0) membersOf(owner, statics).add(member)
    const dot = name.indexOf(".")
    if (candidate.kind === "method" && member === undefined && dot >= 0) instanceMethods.add(name)
    else if (candidate.kind === "function" || candidate.kind === "method") {
      functions.add(name.replaceAll(memberSeparator("static"), "."))
    }
    if (candidate.kind === "call") continue
    for (const exported of exportedNames(candidate)) exports.set(exported, name)
    if (dot < 0) {
      const holder = candidate.kind === "module" ? EXPORT_ASSIGNMENT_NAME : name
      const given = membersGiven(candidate)
      if (given.size > 0) objects.set(holder, given)
      declared.add(name)
      const value = declaredValueOf(candidate)
      if (value !== null) values.set(name, value)
      const type = TYPE_DECLARATIONS.get(candidate.kind)
      // A class or a variable may share its name with an interface or an alias.
      if (type !== undefined && (types.get(name) ?? "type") === "type") types.set(name, type)
      if (candidate.kind !== "class") continue
      for (const member of namesIn(candidate.staticMembers)) membersOf(name, statics).add(member)
      const superclass = typeof candidate.superclass === "string" ? candidate.superclass : undefined
      classes.set(name, {
        superclass,
        methods: membersOf(name, methods),
        statics: membersOf(name, statics),
        fields: new Set(namesIn(candidate.instanceMembers)),
      })
      continue
    }
    if (name.indexOf(".", dot + 1) >= 0) continue
    membersOf(name.slice(0, dot), methods).add(name.slice(dot + 1))
  }
  // An object's method is called by its path, where a class has one for its instances alone.
  for (const path of instanceMethods) {
    if (!classes.has(path.slice(0, path.lastIndexOf(".")))) functions.add(path)
  }
  return {
    classes,
    functions,
    objects,
    values: namedFromTheirReceivers(values),
    exports,
    declared,
    types,
  }
}

// A plugin outside the tree may write anything where these read.
const namesIn = (written: unknown): string[] =>
  Array.isArray(written) ? written.filter((name) => typeof name === "string").map(toNfc) : []

function membersGiven({
  valueMembers,
}: SymbolCandidate<OpaqueAstNode>): ReadonlyMap<string, string> {
  const written: unknown = valueMembers
  if (typeof written !== "object" || written === null) return new Map()
  return new Map(
    Object.entries(written).flatMap(([member, held]) =>
      typeof held === "string" ? [[toNfc(member), toNfc(held)] as const] : [],
    ),
  )
}

function namedFromTheirReceivers(
  values: ReadonlyMap<string, DeclaredValue>,
): ReadonlyMap<string, DeclaredValue> {
  return new Map(
    [...values].map(([name, value]) => [
      name,
      value.call === undefined ? value : { ...value, call: calledOnWhatIsHeld(value.call, values) },
    ]),
  )
}

function calledOnWhatIsHeld(call: string, values: ReadonlyMap<string, DeclaredValue>): string {
  const followed = new Set<string>()
  let written = call
  for (;;) {
    const dot = written.indexOf(".")
    const head = dot < 0 ? written : written.slice(0, dot)
    const held = dot < 0 || followed.has(head) ? undefined : values.get(head)
    if (held === undefined) return written
    followed.add(head)
    const members = written.slice(dot)
    if (held.type !== undefined) return held.type + members
    written = held.call + members
  }
}

// A plugin outside the tree may write anything here. A type the declaration names says what the
// variable holds over any call it is initialised with.
function declaredValueOf(candidate: SymbolCandidate<OpaqueAstNode>): DeclaredValue | null {
  const type: unknown = candidate.valueType
  if (typeof type === "string" && type.length > 0) return { type }
  const site: unknown = candidate.valueCall
  if (typeof site !== "object" || site === null) return null
  const call = calledOnWhatMadeIt(site)
  if (call === null) return null
  const { args, receiverCall }: Partial<Record<keyof CallSiteRef, unknown>> = site
  return {
    call,
    ...(isCallArguments(args) ? { args } : {}),
    ...(isCallSiteRef(receiverCall) ? { receiverCall } : {}),
  }
}

/**
 * A call's target, with what its receiver is read off the call where the target cannot say it:
 * `MongoClient.db` for `new MongoClient(url).db("app")`.
 */
function calledOnWhatMadeIt(site: object): string | null {
  const { target, receiverType, receiverCall }: Partial<Record<keyof CallSiteRef, unknown>> = site
  if (typeof target !== "string" || target.length === 0) return null
  const receiver =
    typeof receiverType === "string"
      ? receiverType
      : typeof receiverCall === "object" && receiverCall !== null
        ? calledOnWhatMadeIt(receiverCall)
        : null
  return receiver ? receiver + target.slice(target.lastIndexOf(".")) : target
}

// A plugin outside the tree may write anything in `derivedBy`.
function exportedNames(candidate: SymbolCandidate<OpaqueAstNode>): string[] {
  const written: unknown = candidate.derivedBy
  const derivedBy = Array.isArray(written)
    ? written.filter((token): token is string => typeof token === "string")
    : []
  return exportNames({ name: candidate.name, derivedBy }).map(toNfc)
}

// Several `export *` targets exporting one name: what any of them leads to.
function joinedUpstream(found: readonly Upstream[]): Upstream {
  const [first, ...others] = found
  if (first === undefined || others.length === 0) return first ?? { sources: [], origin: null }
  const sources = [...new Set(found.flatMap((upstream) => upstream.sources))].sort(compareCodeUnit)
  if (!others.every((upstream) => sameHop(upstream.origin, first.origin))) {
    return { sources, origin: null }
  }
  return { sources, origin: (found.find(({ origin }) => origin?.external) ?? first).origin }
}

function sameHop(a: Hop | null, b: Hop | null): boolean {
  return a === b || (a !== null && b !== null && a.source === b.source && a.imported === b.imported)
}

/** The `origins` and `originNames` an edge gains, over those it holds. */
class PackageOrigins {
  readonly #origins: Map<string, string>
  readonly #names: Map<string, string>
  #added = 0

  constructor(edge: ImportEdge) {
    this.#origins = new Map(edge.origins ?? [])
    this.#names = new Map(edge.originNames ?? [])
  }

  get isEmpty(): boolean {
    return this.#added === 0
  }

  set(name: string, origin: Hop): void {
    this.#origins.set(name, origin.source)
    if (origin.imported === name) this.#names.delete(name)
    else this.#names.set(name, origin.imported)
    this.#added++
  }

  onto(edge: ImportEdge): ImportEdge {
    if (this.#added === 0) return edge
    const { originNames: _replaced, ...rest } = edge
    return this.#names.size === 0
      ? { ...rest, origins: this.#origins }
      : { ...rest, origins: this.#origins, originNames: this.#names }
  }
}

// The import that binds `local`, or for `<namespace>.<name>` the namespace import, as a hop. A
// module bound whole is, by its name alone, the value its `export =` makes it.
function hopOfReading({ edge, imported, past }: BoundPath): Hop | null {
  if (imported !== NAMESPACE) return past.length === 0 ? { source: edge.source, imported } : null
  const [member, ...more] = past
  if (more.length > 0) return null
  return { source: edge.source, imported: member ?? EXPORT_ASSIGNMENT_NAME }
}

interface BoundPath {
  readonly edge: ImportEdge
  /** The export the edge binds the path's head to, `*` for a module bound whole. */
  readonly imported: string
  /** The segments of the path read past what the edge binds. */
  readonly past: readonly string[]
}

/**
 * Of the modules bound whole, the one whose binding takes the most of the path: `a.b` for `a.b.c`
 * where Python binds both `a` and `a.b`. A statement's two readings of the head (`ImportEdge`) give
 * both, the named one first, for the reader to weigh; any other path gives at most one.
 */
function readingsOfPath(edges: readonly ImportEdge[], path: readonly string[]): BoundPath[] {
  const [head = "", ...tail] = path
  let bound: BoundPath | null = null
  for (const edge of edges) {
    if (edge.dynamic) continue
    if (edge.symbols === "*") {
      const past = pastNamespaceBinding(edge, path)
      if (past === null || (bound !== null && bound.past.length < past.length)) continue
      if (bound !== null && isSubmoduleReading(edge, bound.edge, head)) continue
      bound = { edge, imported: NAMESPACE, past }
      continue
    }
    for (const raw of edge.symbols) {
      const binding = splitAliasedImportName(raw)
      if (binding.local === head) bound = { edge, imported: binding.imported, past: tail }
    }
  }
  if (bound === null) return []
  if (bound.imported === NAMESPACE) return [bound]
  const named = bound.edge
  const whole = edges.find((edge) => isSubmoduleReading(edge, named, head))
  return whole === undefined ? [bound] : [bound, { edge: whole, imported: NAMESPACE, past: tail }]
}

const SUPERCLASS = "super"

/**
 * The path a call's receiver is written as, where a class can be what it names: `User.findAll()`.
 * `SUPERCLASS` for what the class of a static member extends.
 */
function classCalledOn(call: CallCandidate, owner: string | null): string | null {
  if (call.localHead === true || call.unboundHead === true || call.inNew) return null
  if (call.dynamicReceiver === true || typeof call.target !== "string") return null
  if ([call.receiverCall, call.receiverAwaitedCall].some((made) => made !== undefined)) return null
  const end = call.target.lastIndexOf(".")
  if (end < 0) return null
  const receiver = call.target.slice(0, end)
  if (receiver === "this") return call.thisBinding === "class" ? owner : null
  if (receiver === SUPERCLASS && call.thisBinding !== "class") return null
  return receiver
}

/** The targets of the calls that made what a call is made on or calls, each back through its own maker. */
function makersOf(call: CallCandidate): string[] {
  // A plugin outside the tree may write anything here.
  const from = (made: unknown): string[] => {
    if (typeof made !== "object" || made === null) return []
    const {
      target,
      receiverCall,
      receiverAwaitedCall,
      receiverRootCall,
      receiverRootAwaitedCall,
      calleeCall,
      calleeAwaitedCall,
    }: Partial<Record<keyof CallSiteRef, unknown>> = made
    return [
      ...(typeof target === "string" ? [target] : []),
      ...from(receiverCall),
      ...from(receiverAwaitedCall),
      ...from(receiverRootCall),
      ...from(receiverRootAwaitedCall),
      ...from(calleeCall),
      ...from(calleeAwaitedCall),
    ]
  }
  return [
    call.receiverCall,
    call.receiverAwaitedCall,
    call.receiverRootCall,
    call.receiverRootAwaitedCall,
    call.calleeCall,
    call.calleeAwaitedCall,
  ].flatMap(from)
}

// The export a call's receiver reads, in edges that bind each name once: the one its leading name
// imports, or for a namespace import the member read off it.
function exportReadBy(
  edges: readonly ImportEdge[],
  target: string,
): { readonly edge: ImportEdge; readonly imported: string } | null {
  const [bound] = readingsOfPath(edges, target.split("."))
  if (bound === undefined || bound.imported !== NAMESPACE) return bound ?? null
  const [member, ...rest] = bound.past
  return member === undefined || rest.length === 0 ? null : { edge: bound.edge, imported: member }
}

// A type is the export itself, whereas a call's target reads a member off the import.
function exportNamedBy(
  edges: readonly ImportEdge[],
  written: string,
): { readonly edge: ImportEdge; readonly imported: string } | null {
  const [bound] = readingsOfPath(edges, written.split("."))
  if (bound === undefined || bound.imported !== NAMESPACE) return bound ?? null
  const [member] = bound.past
  return member === undefined ? null : { edge: bound.edge, imported: member }
}

// The export a call calls itself, rather than a member of it: an imported name, or a namespace's member.
function exportCalledBy(
  edges: readonly ImportEdge[],
  target: string,
): { readonly edge: ImportEdge; readonly imported: string } | null {
  const [bound] = readingsOfPath(edges, target.split("."))
  if (bound === undefined) return null
  const { edge, imported, past } = bound
  const [name, ...rest] = imported === NAMESPACE ? past : [imported, ...past]
  return name === undefined || rest.length > 0 ? null : { edge, imported: name }
}

/** The names an edge binds in the importing module, as the edge's module exports them. */
function boundNames(edge: ImportEdge): readonly string[] {
  if (edge.dynamic) return []
  if (edge.symbols === "*") return edge.namespaceBinding === undefined ? [] : [NAMESPACE]
  return edge.symbols.map((raw) => splitAliasedImportName(raw).imported)
}

interface ReexportReading {
  readonly edge: ImportEdge
  readonly hop: Hop
}

/**
 * The re-export of `name`: the first edge's, or a statement's two readings of it (`ImportEdge`),
 * the named one first, for the reader to weigh.
 */
function reexportReadingsOf(edges: readonly ImportEdge[], name: string): ReexportReading[] {
  for (const [index, edge] of edges.entries()) {
    if (edge.dynamic) continue
    const reexport = edge.reexports?.find((entry) => entry.exported === name)
    if (reexport === undefined) continue
    const first = { edge, hop: { source: edge.source, imported: reexport.imported } }
    if (edge.symbols === "*") return [first]
    const whole = edges.slice(index + 1).find((other) => isSubmoduleReading(other, edge, name))
    const submodule = whole?.reexports?.find((entry) => entry.exported === name)
    return whole === undefined || submodule === undefined
      ? [first]
      : [first, { edge: whole, hop: { source: whole.source, imported: submodule.imported } }]
  }
  return []
}
