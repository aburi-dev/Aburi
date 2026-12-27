import {
  type CallCandidate,
  type CallSiteRef,
  type Confidence,
  type FileSummary,
  type ImportBinding,
  type ImportEdge,
  type ImportedResult,
  type ImportedValue,
  isSubmoduleReading,
  type PackageReference,
  PLUGIN_SCHEMA_URL,
  type PluginInputErrorCode,
} from "@aburi/types"

export type { PluginInputErrorCode }

export type NonEmptySegments = readonly [string, ...string[]]

export interface PluginInputOrigin {
  /** Plugin name used as the message prefix, e.g. `"effects-drizzle"`. */
  readonly plugin: string
  /** Path of the source file the candidate came from. */
  readonly filePath: string
}

/** A language plugin's output that breaks the contract the guard's caller reads it under. */
export class PluginInputError extends Error {
  readonly code: PluginInputErrorCode
  /** The plugin whose guard refused the value. */
  readonly plugin: string
  readonly filePath: string

  constructor(message: string, code: PluginInputErrorCode, origin: PluginInputOrigin) {
    super(message)
    this.name = "PluginInputError"
    this.code = code
    this.plugin = origin.plugin
    this.filePath = origin.filePath
  }
}

export interface CallTargetSegments {
  readonly segments: NonEmptySegments
  readonly last: string
}

export function assertNonEmptySegments(
  target: string,
  origin: PluginInputOrigin,
): CallTargetSegments {
  const where = `${origin.plugin} (${origin.filePath})`
  if (target.length === 0) {
    throw new PluginInputError(
      `${where}: CallCandidate.target is empty — language plugin emitted an unnormalized callee`,
      "unnormalized-callee",
      origin,
    )
  }

  const [first = "", ...rest] = target.split(".")

  const emptySegment = () =>
    new PluginInputError(
      `${where}: CallCandidate.target "${target}" has empty segment(s) — language plugin emitted an unnormalized callee`,
      "unnormalized-callee",
      origin,
    )
  if (first.length === 0) throw emptySegment()

  let last = first
  for (const segment of rest) {
    if (segment.length === 0) throw emptySegment()
    last = segment
  }

  return { segments: [first, ...rest], last }
}

export function assertImportEdgeSource(edge: ImportEdge, origin: PluginInputOrigin): void {
  if (edge.source.length > 0) return
  throw new PluginInputError(
    `${origin.plugin} (${origin.filePath}, line ${edge.line}): ImportEdge.source is empty — language plugin emitted an unnormalized import edge`,
    "unnormalized-import-source",
    origin,
  )
}

export type ImportBindingHalves = ImportBinding

export function assertImportBinding(
  binding: ImportBindingHalves,
  raw: string,
  edge: ImportEdge,
  origin: PluginInputOrigin,
): void {
  if (binding.imported.length > 0 && binding.local.length > 0) return
  throw new PluginInputError(
    `${origin.plugin} (${origin.filePath}, line ${edge.line}): ImportEdge.symbols entry "${raw}" has an empty half — language plugin emitted an unnormalized import edge`,
    "unnormalized-import-binding",
    origin,
  )
}

export function assertNamespaceBinding(
  binding: string,
  edge: ImportEdge,
  origin: PluginInputOrigin,
): void {
  if (binding.length > 0) return
  throw new PluginInputError(
    `${origin.plugin} (${origin.filePath}, line ${edge.line}): ImportEdge.namespaceBinding is empty — language plugin emitted an unnormalized import edge`,
    "unnormalized-namespace-binding",
    origin,
  )
}

export function hasMatchingImport(
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
  matches: (source: string) => boolean,
): boolean {
  for (const edge of imports) assertImportEdgeSource(edge, origin)
  return imports.some((edge) => matches(edge.source))
}

/** An import binding a local name: the edge that binds it and the name its module exports. */
export interface BoundImport {
  readonly edge: ImportEdge
  /** The name the edge's module exports, `*` for a namespace import. */
  readonly imported: string
}

/**
 * The import that binds `local` in the module, or `null` where none does: a named or default
 * import whose local it is, or a namespace import under that name. The last edge wins, as the last
 * declaration of a name would, save the submodule reading of a name its statement imports by name
 * (`isSubmoduleReading`): the scan hands an effect plugin the reading that holds, and a plugin with
 * no sight of the modules takes the named one.
 */
export function importBindingOf(
  imports: readonly ImportEdge[],
  local: string,
  origin: PluginInputOrigin,
): BoundImport | null {
  let bound: BoundImport | null = null
  for (const edge of imports) {
    assertImportEdgeSource(edge, origin)
    const found = edgeBinding(edge, local, origin)
    if (found === null) continue
    if (bound !== null && bound.imported !== "*" && isSubmoduleReading(edge, bound.edge, local)) {
      continue
    }
    bound = found
  }
  return bound
}

/** An import binding a dotted path's leading name, and the segments the path reads past it. */
export interface BoundPath extends BoundImport {
  readonly past: readonly string[]
}

/**
 * The import that binds a dotted path's leading name, read as far as a whole-module binding of
 * several segments takes the path: Python's `import a.b` binds `a` to `a` and reaches `a.b` through
 * it, so `a.b.c` is `c` read off `a.b`. The binding spelling the most of the path wins, the later of
 * two alike. `null` where no import binds the leading name.
 */
export function importBindingOfPath(
  imports: readonly ImportEdge[],
  [head, ...tail]: NonEmptySegments,
  origin: PluginInputOrigin,
): BoundPath | null {
  const bound = importBindingOf(imports, head, origin)
  if (bound === null) return null
  let reached: BoundPath = { ...bound, past: tail }
  // A dotted binding reaches its module only while the leading name is bound to a module.
  if (bound.imported !== "*") return reached
  for (const edge of imports) {
    if (edge.dynamic || edge.symbols !== "*" || edge.namespaceBinding === undefined) continue
    assertNamespaceBinding(edge.namespaceBinding, edge, origin)
    const [first, ...rest] = edge.namespaceBinding.split(".")
    if (first !== head || rest.length === 0 || rest.length > tail.length) continue
    if (rest.some((segment, index) => tail[index] !== segment)) continue
    const past = tail.slice(rest.length)
    if (past.length <= reached.past.length) reached = { edge, imported: "*", past }
  }
  return reached
}

function edgeBinding(
  edge: ImportEdge,
  local: string,
  origin: PluginInputOrigin,
): BoundImport | null {
  if (edge.dynamic) return null
  if (edge.symbols === "*") {
    if (edge.namespaceBinding === undefined) return null
    assertNamespaceBinding(edge.namespaceBinding, edge, origin)
    return edge.namespaceBinding === local ? { edge, imported: "*" } : null
  }
  let bound: BoundImport | null = null
  for (const binding of importBindingsOf(edge, origin)) {
    if (binding.local === local) bound = { edge, imported: binding.imported }
  }
  return bound
}

// Every call of a file looks its leading name up again in the same edges.
const edgeBindings = new WeakMap<ImportEdge, readonly ImportBindingHalves[]>()

/**
 * The names a named or default import binds, each beside the name its module exports; none for a
 * namespace import or a dynamic one, which binds no name.
 */
export function importBindingsOf(
  edge: ImportEdge,
  origin: PluginInputOrigin,
): readonly ImportBindingHalves[] {
  let bindings = edgeBindings.get(edge)
  if (bindings === undefined) {
    const written = edge.symbols === "*" || edge.dynamic ? [] : edge.symbols
    bindings = written.map((raw) => {
      const binding = importBindingHalves(raw)
      assertImportBinding(binding, raw, edge, origin)
      return binding
    })
    edgeBindings.set(edge, bindings)
  }
  return bindings
}

// As `@aburi/core` splits an entry, which this package cannot import.
function importBindingHalves(raw: string): ImportBindingHalves {
  const marker = raw.indexOf(" as ")
  if (marker < 0) return { imported: raw.trim(), local: raw.trim() }
  return { imported: raw.slice(0, marker).trim(), local: raw.slice(marker + 4).trim() }
}

/**
 * How far the file's imports place a call's client. The import that binds the call's leading name
 * answers first, wherever the scan followed it: a name whose re-exports end at another package, or
 * that a workspace module declares without importing a matching one, is `null` whatever else the
 * file imports. A name no import binds, or one bound by an import the scan could not follow, is
 * answered by the file as a whole.
 * - `direct`: that import is of a matching module, or its re-exports end at one
 *   (`ImportEdge.origins`); answered by the file as a whole, the file imports a matching module.
 * - `bound`: that import leads to a workspace module that imports a matching one
 *   (`ImportEdge.upstream`), as `import { prisma } from "./db"` does: the name is declared beside
 *   the library, which does not make it the library's client.
 * - `reached`: only a workspace module the file imports another name from does, as
 *   `./prisma.service` does for `PrismaService` beside `this.prisma`.
 * - `null`: nothing does.
 */
export type ImportGate = "direct" | "bound" | "reached" | null

export function importGate(
  imports: readonly ImportEdge[],
  head: string,
  origin: PluginInputOrigin,
  matches: (source: string) => boolean,
): ImportGate {
  // What the name is bound to says more than what else the file imports, so a type imported from
  // the library beside it leaves the answer as it was.
  const binding = nameImportGate(imports, head, origin, matches)
  return binding === "unfollowed" ? fileImportGate(imports, origin, matches) : binding
}

/**
 * `importGate` answered by the import that binds the name alone: `unfollowed` where no import binds
 * it, or one the scan could not follow does.
 */
export function nameImportGate(
  imports: readonly ImportEdge[],
  name: string,
  origin: PluginInputOrigin,
  matches: (source: string) => boolean,
): Exclude<ImportGate, "reached"> | "unfollowed" {
  const bound = importBindingOf(imports, name, origin)
  return bound === null ? "unfollowed" : bindingGate(bound, matches)
}

/**
 * `importGate` answered by the file as a whole, as it is for a name no import binds: for a call
 * whose leading name a scope inside the module declares (`CallCandidate.localHead`), which hides an
 * import of the same name.
 */
export function fileImportGate(
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
  matches: (source: string) => boolean,
): Exclude<ImportGate, "bound"> {
  const facts = edgeFactsFor(matches)
  let direct = false
  let reached = false
  for (const edge of imports) {
    assertImportEdgeSource(edge, origin)
    const fact = facts(edge)
    direct ||= fact.direct
    reached ||= fact.reaches
  }
  if (direct) return "direct"
  return reached ? "reached" : null
}

function bindingGate(
  bound: BoundImport,
  matches: (source: string) => boolean,
): Exclude<ImportGate, "reached"> | "unfollowed" {
  const { edge, imported } = bound
  const reexported = edge.origins?.get(imported)
  if (matches(edge.source) || (reexported !== undefined && matches(reexported))) return "direct"
  if (reexported !== undefined) return null
  const upstream = edge.upstream?.get(imported)
  if (upstream === undefined) return "unfollowed"
  return upstream.some(matches) ? "bound" : null
}

interface EdgeFacts {
  /** The edge's own specifier matches. */
  readonly direct: boolean
  /** A specifier in the edge's `upstream` matches. */
  readonly reaches: boolean
}

// Every call of a file asks again of the same edges, and an edge's `upstream` can be long.
const edgeFactsByMatcher = new WeakMap<
  (source: string) => boolean,
  (edge: ImportEdge) => EdgeFacts
>()

function edgeFactsFor(matches: (source: string) => boolean): (edge: ImportEdge) => EdgeFacts {
  let facts = edgeFactsByMatcher.get(matches)
  if (facts === undefined) {
    const known = new WeakMap<ImportEdge, EdgeFacts>()
    facts = (edge) => {
      let fact = known.get(edge)
      if (fact === undefined) {
        const upstream = edge.upstream === undefined ? [] : [...edge.upstream.values()]
        fact = {
          direct: matches(edge.source),
          reaches: upstream.some((sources) => sources.some(matches)),
        }
        known.set(edge, fact)
      }
      return fact
    }
    edgeFactsByMatcher.set(matches, facts)
  }
  return facts
}

/**
 * Whether the type a receiver is declared with is a matching module's, read through the import
 * that binds its first segment: the edge's own module, or the one its re-exports end at
 * (`ImportEdge.origins`). `false` where no import binds it or the call carries no type.
 */
export function receiverTypeFromMatchingModule(
  imports: readonly ImportEdge[],
  receiverType: string | undefined,
  origin: PluginInputOrigin,
  matches: (source: string) => boolean,
): boolean {
  if (receiverType === undefined || receiverType.length === 0) return false
  const bound = importBindingOfPath(imports, segmentsOf(receiverType), origin)
  if (bound === null) return false
  return matches(bound.edge.origins?.get(bound.imported) ?? bound.edge.source)
}

// The platform's own collections and stores, whose `delete`, `update`, `select` and `transaction` a
// database client's methods share a name with.
const PLATFORM_CLASSES: ReadonlySet<string> = new Set([
  "Array",
  "Cache",
  "CacheStorage",
  "CookieStore",
  "FormData",
  "Headers",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "IDBCursor",
  "IDBCursorWithValue",
  "IDBDatabase",
  "IDBIndex",
  "IDBObjectStore",
  "Map",
  "ReadonlyArray",
  "ReadonlyMap",
  "ReadonlySet",
  "Set",
  "Storage",
  "URLSearchParams",
  "WeakMap",
  "WeakSet",
])

/** What tells a library's types from another's: its modules, and the word its name is. */
export interface LibraryNaming {
  readonly matches: (source: string) => boolean
  readonly word: string
}

/**
 * Whose API an object is, where it is known not to be the library's. The platform's is never the
 * library's client. Another package's may be, since a private package can export a client of the
 * library's under a type of its own.
 */
export type OtherApi = "platform" | "package"

/**
 * Whose a declared type is, where it is known not to be the library's: a class of the platform's,
 * or a type a package outside the workspace is known to export (`ImportEdge.external`). `null` for
 * a type the source leaves open: one a workspace module declares, the file itself included, one
 * whose import leads nowhere the scan can tell, and one whose name carries the library's, as a
 * package that wraps the library names its client (`PrismaService` from `nestjs-prisma`).
 */
export function otherApiOfType(
  file: Pick<FileSummary, "imports" | "declared">,
  type: string | undefined,
  origin: PluginInputOrigin,
  library: LibraryNaming,
): OtherApi | null {
  if (type === undefined || type.length === 0) return null
  const bound = importBindingOfPath(file.imports, segmentsOf(type), origin)
  if (bound === null) {
    return PLATFORM_CLASSES.has(type) && file.declared?.has(type) !== true ? "platform" : null
  }
  const { edge, imported } = bound
  if (edge.external?.has(imported) !== true) return null
  return isLibraryExport(edge.origins?.get(imported) ?? edge.source, type, library)
    ? null
    : "package"
}

/**
 * Whose object the source declares a call's receiver to be, where it is known not to be the
 * library's: by the type it is declared with, as `otherApiOfType` reads it, or by the package class
 * a workspace class inherits the member called from.
 */
export function otherApiOfReceiver(
  file: Pick<FileSummary, "imports" | "declared">,
  call: Pick<CallCandidate, "receiverType" | "inheritedFrom">,
  origin: PluginInputOrigin,
  library: LibraryNaming,
): OtherApi | null {
  const { receiverType, inheritedFrom } = call
  if (inheritedFrom === undefined) return otherApiOfType(file, receiverType, origin, library)
  if (inheritedFrom.external !== true) return null
  return isLibraryExport(inheritedFrom.source, inheritedFrom.written, library) ? null : "package"
}

function isLibraryExport(source: string, written: string, library: LibraryNaming): boolean {
  return library.matches(source) || identifierWords(written).includes(library.word)
}

/**
 * A name the file writes, read through the import of its leading name: the package, as the import
 * or the re-exports it leads through name it (`ImportEdge.origins`), and the names that reach it
 * from there, the one the package exports first (`ImportEdge.originNames`): `["default", "create"]` for `axios.create` after
 * `import axios from "axios"`, `["create"]` after `import * as axios from "axios"`.
 */
export interface PackagePath {
  readonly source: string
  readonly path: readonly string[]
}

/** `null` where no import binds the leading name. */
export function packagePathOf(
  imports: readonly ImportEdge[],
  written: string,
  origin: PluginInputOrigin,
): PackagePath | null {
  const bound = importBindingOfPath(imports, segmentsOf(written), origin)
  if (bound === null) return null
  const source = bound.edge.origins?.get(bound.imported) ?? bound.edge.source
  const imported = bound.edge.originNames?.get(bound.imported) ?? bound.imported
  return { source, path: imported === "*" ? bound.past : [imported, ...bound.past] }
}

function segmentsOf(written: string): NonEmptySegments {
  const [head = written, ...rest] = written.split(".")
  return [head, ...rest]
}

/** What `packagePathOf` reads, for a name another module writes (`ImportEdge.values`). */
export function packagePathOfReference(reference: PackageReference): PackagePath {
  const members = reference.written.split(".").slice(1)
  return {
    source: reference.source,
    path: reference.imported === "*" ? members : [reference.imported, ...members],
  }
}

/**
 * The names a package path reads past the package's module: under CommonJS a default import is the
 * module object, whose members are the exports, so `["default", "Queue"]` reads as `["Queue"]`, and
 * `["default"]` alone as the module itself, `[]`.
 */
export function exportedNamesOf(path: readonly string[]): readonly string[] {
  return path[0] === "default" ? path.slice(1) : path
}

/** The methods of Node.js's `EventEmitter` that give back the emitter they are called on. */
export const EMITTER_METHODS = [
  "addListener",
  "off",
  "on",
  "once",
  "prependListener",
  "prependOnceListener",
  "removeAllListeners",
  "removeListener",
  "setMaxListeners",
] as const

/** Each of `names`, as members that all hold or give back one role. */
export function membersOfRole<Role>(
  role: Role,
  names: readonly string[],
): Readonly<Record<string, Role>> {
  return Object.fromEntries(names.map((name) => [name, role]))
}

/**
 * Whether the call's leading name can be one an import binds: a name a scope inside the module
 * declares, or one nothing declares, is no import's.
 */
export function headMayBeImported(call: Pick<CallCandidate, "localHead" | "unboundHead">): boolean {
  return call.localHead !== true && call.unboundHead !== true
}

/** What a call's receiver holds where a workspace module it is imported from declares it. */
export interface ImportedReceiver {
  readonly value: ImportedValue
  /** The target's segments past the imported name: the members the call reads off the value. */
  readonly members: readonly string[]
}

/**
 * Read off `ImportEdge.values` for the name the call's leading name imports, or for a namespace
 * import the member the target reads off it. `null` where the scan handed no value for it.
 */
export function importedReceiverOf(
  imports: readonly ImportEdge[],
  segments: NonEmptySegments,
  origin: PluginInputOrigin,
): ImportedReceiver | null {
  const read = exportReadBy(imports, segments, origin)
  const value = read?.edge.values?.get(read.exported)
  return read === null || value === undefined ? null : { value, members: read.members }
}

/** `ImportedReceiver`, for a name that holds what calling a value gave. */
export interface ImportedResultReceiver extends Pick<ImportedReceiver, "members"> {
  readonly result: ImportedResult
}

/** Read off `ImportEdge.results`, as `importedReceiverOf` reads `ImportEdge.values`. */
export function importedResultOf(
  imports: readonly ImportEdge[],
  segments: NonEmptySegments,
  origin: PluginInputOrigin,
): ImportedResultReceiver | null {
  const read = exportReadBy(imports, segments, origin)
  const result = read?.edge.results?.get(read.exported)
  return read === null || result === undefined ? null : { result, members: read.members }
}

interface ExportRead extends Pick<ImportedReceiver, "members"> {
  readonly edge: ImportEdge
  readonly exported: string
}

function exportReadBy(
  imports: readonly ImportEdge[],
  segments: NonEmptySegments,
  origin: PluginInputOrigin,
): ExportRead | null {
  const bound = importBindingOfPath(imports, segments, origin)
  if (bound === null) return null
  const [exported, ...members] =
    bound.imported === "*" ? bound.past : [bound.imported, ...bound.past]
  return exported === undefined ? null : { edge: bound.edge, exported, members }
}

/** What a request's URL is read as where the source does not spell it, and what stands for a substitution. */
export const UNSPELLED = "*"

/** A rule's text is cut at the same length, and a data URL can be megabytes long. */
const SPELLING_MAX_CODE_POINTS = 120

/** How text is spelled: cut as `capSpelling` cuts it, or with `whole`, its whitespace collapsed alone. */
export interface SpellingOptions {
  readonly whole?: boolean
}

/**
 * An argument as the source spells it: a literal's value, or a template's text with each run of
 * substitutions read as one `*`, its whitespace collapsed and cut as `capSpelling` does. `null`
 * for any other argument.
 */
export function spelledArgument(
  call: Pick<CallCandidate, "literalArgs" | "templateArgs">,
  index: number,
  options: SpellingOptions = {},
): string | null {
  const literal = call.literalArgs[index] ?? null
  if (literal !== null) return spelledText(literal, options)
  const pieces = call.templateArgs?.[index] ?? null
  return pieces === null ? null : spelledText(pieces, options)
}

/**
 * A member of an object literal argument as the source spells it, read as `spelledArgument` reads
 * an argument. `null` where the argument is no such object, the object has no such member, or the
 * member holds another value.
 */
export function spelledMember(
  call: Pick<CallCandidate, "objectArgs" | "objectTemplateArgs">,
  index: number,
  name: string,
  options: SpellingOptions = {},
): string | null {
  const members = call.objectArgs?.[index] ?? null
  if (members === null || !Object.hasOwn(members, name)) return null
  const literal = members[name] ?? null
  if (literal !== null) return spelledText(literal, options)
  const templates = call.objectTemplateArgs?.[index] ?? null
  const pieces = templates !== null && Object.hasOwn(templates, name) ? templates[name] : undefined
  return pieces === undefined ? null : spelledText(pieces, options)
}

/** Text, or a template's text around its substitutions, spelled as `spelledArgument` spells one. */
export function spelledText(
  written: string | readonly string[],
  { whole = false }: SpellingOptions = {},
): string {
  const text = typeof written === "string" ? written : spelledTemplate(written)
  return whole ? collapsedWhitespace(text) : capSpelling(text)
}

function spelledTemplate([first = "", ...rest]: readonly string[]): string {
  let text = first
  let previous = first
  for (const piece of rest) {
    if (text.length === 0 || previous.length > 0) text += UNSPELLED
    text += piece
    previous = piece
  }
  return text
}

/**
 * Text with each run of whitespace one space, cut to 120 code points plus `...`, as a rule's text
 * is, so a URL a template spreads over lines reads alike under LF and CRLF.
 */
export function capSpelling(text: string): string {
  const points = Array.from(collapsedWhitespace(text))
  return points.length > SPELLING_MAX_CODE_POINTS
    ? `${points.slice(0, SPELLING_MAX_CODE_POINTS).join("")}...`
    : points.join("")
}

function collapsedWhitespace(text: string): string {
  return text.replace(/\s+/gu, " ")
}

export function identifierWords(name: string): string[] {
  const words: string[] = []
  for (const chunk of name.split(/[^A-Za-z0-9]+/)) {
    for (const word of chunk.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g) ?? []) {
      words.push(word.toLowerCase())
    }
  }
  return words
}

const INSTANCE_WORDS: ReadonlySet<string> = new Set([
  "client",
  "conn",
  "connection",
  "database",
  "db",
  "instance",
  "pool",
  "primary",
  "read",
  "reader",
  "replica",
  "transaction",
  "trx",
  "tx",
  "write",
  "writer",
])

/** Whether a name says it holds a library's instance: `readKnex` and `knexClient`, not `knexLogger`. */
export function namesInstanceOf(library: string, name: string): boolean {
  const words = identifierWords(name)
  const at = words.lastIndexOf(library)
  return at >= 0 && words.slice(at + 1).every((word) => INSTANCE_WORDS.has(word))
}

/**
 * Whether the receiver is a field of `this`, `this.redis.get()`. The call that initializes one is
 * its `receiverCall`; where that is a function of the workspace, which says nothing of what it gives
 * back, the field still goes by its name, as one nothing initializes does.
 */
export function receiverIsField(
  segments: NonEmptySegments,
  call: Pick<CallCandidate, "dynamicReceiver">,
): boolean {
  return segments[0] === "this" && segments.length === 3 && call.dynamicReceiver !== true
}

/**
 * How many of a target's segments spell what its receiver is a member of: a name, `this.x`, or all
 * of a call written in place, two for `clients.make().users.list()`.
 */
export function receiverRootLength(
  segments: readonly string[],
  { receiverRootCall }: Pick<CallSiteRef, "receiverRootCall">,
): number {
  const made = receiverRootCall?.target.split(".") ?? []
  const isWritten = made.every((name, at) => bareName(name) === bareName(segments[at] ?? ""))
  if (made.length > 0 && made.length < segments.length && isWritten) return made.length
  return segments[0] === "this" ? 2 : 1
}

// `seenRef.current!` asserts the ref holds a value and names the same one.
function bareName(segment: string): string {
  return segment.replace(/!+$/, "")
}

const REF_VALUE_MEMBER = "current"
const REF_MAKERS: ReadonlySet<string> = new Set(["useRef", "createRef"])

/**
 * Whether a call's receiver is what a React ref holds, `seenRef.current`: a value of any kind, whose
 * member names neither a client nor a model of one. A ref is told by the call that makes it, or by
 * the name it goes by.
 */
export function receiverHeldByRef(
  segments: NonEmptySegments,
  call: Pick<CallCandidate, "receiverRootCall">,
): boolean {
  const [ref, member] = segments.slice(-3, -1)
  if (ref === undefined || bareName(member ?? "") !== REF_VALUE_MEMBER) return false
  if (identifierWords(ref).at(-1) === "ref") return true
  // The call makes the leading name, or the field of `this`, that the member is read off.
  const isRoot = segments.length === (segments[0] === "this" ? 4 : 3)
  return isRoot && REF_MAKERS.has(call.receiverRootCall?.target.split(".").at(-1) ?? "")
}

export function identifierMentions(name: string, vocabulary: ReadonlySet<string>): boolean {
  return identifierWords(name).some((word) => vocabulary.has(word))
}

export function hasLiteralFirstArgument(call: Pick<CallCandidate, "literalArgs">): boolean {
  return (call.literalArgs[0] ?? null) !== null
}

const SCRIPT_EXTENSION = /\.(?:[cm]?[jt]s|[jt]sx)$/

/** A module's segments as an import spells them, an extension and an `index` file left off. */
export function moduleSegments(specifier: string): readonly string[] {
  const segments = specifier.replace(SCRIPT_EXTENSION, "").split("/")
  if (segments.at(-1) === "index") segments.pop()
  return segments.filter((segment) => segment !== "" && segment !== "." && segment !== "..")
}

/** Whether a module's last segments are `tail`: `db/client` ends `../src/db/client`. */
export function endsWithSegments(segments: readonly string[], tail: readonly string[]): boolean {
  if (tail.length === 0 || tail.length > segments.length) return false
  const offset = segments.length - tail.length
  return tail.every((segment, index) => segments[offset + index] === segment)
}

export function matchesModuleOrSubpath(...roots: readonly string[]): (source: string) => boolean {
  return (source) => roots.some((root) => source === root || source.startsWith(`${root}/`))
}

export function receiverConfidence(
  clientSegment: string | undefined,
  call: Pick<CallCandidate, "dynamicReceiver" | "argumentCount">,
  maxArguments: number,
  namesClient: (segment: string) => boolean,
): Confidence {
  if (call.dynamicReceiver === true) return "medium"
  if (call.argumentCount > maxArguments) return "medium"
  if (clientSegment !== undefined && namesClient(clientSegment)) return "high"
  return "medium"
}

/** The tier of a receiver whose declared type is the library's own: a recognised name's. */
export function typedReceiverConfidence(
  call: Pick<CallCandidate, "dynamicReceiver" | "argumentCount">,
  maxArguments: number,
): Confidence {
  if (call.dynamicReceiver === true) return "medium"
  return call.argumentCount > maxArguments ? "medium" : "high"
}

/** The core effects a database client's call sends, as the ORM and ODM plugins classify them. */
export type DatabaseEffect = "db.read" | "db.write" | "db.transaction" | "db.migration"

/** What a database method's call sends, and the most arguments it takes in any version read. */
export interface DatabaseMethod {
  readonly effectId: DatabaseEffect
  readonly maxArguments: number
}

/** Each database effect's `derivedBy`: `<prefix>:read`, `:write`, `:tx` and `:migration`. */
export function databaseDerivedBy(prefix: string): Readonly<Record<DatabaseEffect, string>> {
  return {
    "db.read": `${prefix}:read`,
    "db.write": `${prefix}:write`,
    "db.transaction": `${prefix}:tx`,
    "db.migration": `${prefix}:migration`,
  }
}

// The ORM plugins read overlapping shapes, `<client>.<verb>` and `<client>.<model>.<verb>`. Each one
// that steps aside for another reads that one's vocabulary from here, so the two cannot drift apart.

const PRISMA_CLIENT_WORDS_LIST = ["prisma", "db", "database", "orm", "tx", "trx"] as const

export type PrismaClientWord = (typeof PRISMA_CLIENT_WORDS_LIST)[number]

/** The words a Prisma client is bound to: `prisma`, `db`, and `tx` for a transaction's. */
export const PRISMA_CLIENT_WORDS: ReadonlySet<PrismaClientWord> = new Set(PRISMA_CLIENT_WORDS_LIST)

export function namesPrismaClient(segment: string): boolean {
  return identifierMentions(segment, PRISMA_CLIENT_WORDS as ReadonlySet<string>)
}

/** `typeorm`, and `@nestjs/typeorm`, which injects TypeORM's repositories and data sources. */
export const TYPEORM_MODULES_LIST: readonly string[] = ["typeorm", "@nestjs/typeorm"]

export const isTypeormModule: (source: string) => boolean = matchesModuleOrSubpath(
  ...TYPEORM_MODULES_LIST,
)

/** The receivers TypeORM's and NestJS's documentation name, by what each is. */
export type TypeormNamedRole = "repository" | "manager" | "dataSource" | "queryRunner" | "query"

/**
 * What a name says a receiver is to TypeORM: `usersRepository` and `repo`, `manager`,
 * `entityManager`, `mongoManager` and `em`, `dataSource` and `AppDataSource`, `queryRunner`, and
 * `queryBuilder` and `qb`, a builder of any query. `tx` and `trx` are Prisma's and Drizzle's names
 * for their own.
 */
export function typeormRoleNamed(segment: string): TypeormNamedRole | null {
  if (segment === "em") return "manager"
  if (segment === "qb") return "query"
  const words = identifierWords(segment)
  const last = words.at(-1)
  const before = words.at(-2)
  if (last === "repository" || last === "repo") return "repository"
  if (last === "manager" && (before === undefined || before === "entity" || before === "mongo")) {
    return "manager"
  }
  if (last === "source" && before === "data") return "dataSource"
  if (last === "runner" && before === "query") return "queryRunner"
  if (last === "builder" && before === "query") return "query"
  return null
}

/**
 * What the name of a call's receiver says it is to TypeORM, read as `typeormRoleNamed` reads it,
 * unless a Prisma client stands behind it: `prisma.manager.update(…)` writes to a `Manager` model.
 */
export function typeormReceiverNamed(segments: NonEmptySegments): TypeormNamedRole | null {
  const receiver = segments.at(-2)
  const role = receiver === undefined ? null : typeormRoleNamed(receiver)
  if (role === null) return null
  const behind = segments.at(-3)
  return behind !== undefined && namesPrismaClient(behind) ? null : role
}

/**
 * Whether a call's receiver goes by a name TypeORM places: `typeormReceiverNamed` places it, and
 * the import binding the leading name, or the file's imports, reach TypeORM (`importGate`). Another
 * ORM plugin leaves such a call to `effects-typeorm`, which reads the type declared for the
 * receiver first, unless that type is its own.
 */
export function namedForTypeorm(
  imports: readonly ImportEdge[],
  segments: NonEmptySegments,
  origin: PluginInputOrigin,
): boolean {
  return (
    typeormReceiverNamed(segments) !== null &&
    importGate(imports, segments[0], origin, isTypeormModule) !== null
  )
}

/**
 * Whether a call's receiver is declared with a class TypeORM exports, or with a workspace class
 * that inherits the member called from one (`CallCandidate.inheritedFrom`): `this.users.update(…)`
 * beside `users: Repository<User>`.
 */
export function declaredByTypeorm(
  imports: readonly ImportEdge[],
  call: Pick<CallCandidate, "receiverType" | "inheritedFrom">,
  origin: PluginInputOrigin,
): boolean {
  if (receiverTypeFromMatchingModule(imports, call.receiverType, origin, isTypeormModule)) {
    return true
  }
  return call.inheritedFrom !== undefined && isTypeormModule(call.inheritedFrom.source)
}

export interface EffectsPluginManifest<Name extends string, DerivedByPrefix extends string> {
  readonly $schema: typeof PLUGIN_SCHEMA_URL
  readonly name: Name
  readonly version: string
  readonly type: "effects"
  readonly engines: { readonly aburi: "*" }
  readonly provides: {
    readonly effects: []
    readonly effectPrefixes: []
    readonly extKinds: []
    readonly extKindPrefixes: []
    readonly derivedByPrefixes: [DerivedByPrefix]
    readonly frameworks: []
  }
}

/**
 * The manifest of an effects plugin that owns no effect ids. `version` is the plugin's release, as
 * its `package.json` names it: the IR records it, and a diff of two IRs warns where it differs.
 */
export function defineEffectsManifest<Name extends string, DerivedByPrefix extends string>(
  name: Name,
  derivedByPrefix: DerivedByPrefix,
  version: string,
): EffectsPluginManifest<Name, DerivedByPrefix> {
  return {
    $schema: PLUGIN_SCHEMA_URL,
    name,
    version,
    type: "effects",
    engines: { aburi: "*" },
    provides: {
      effects: [],
      effectPrefixes: [],
      extKinds: [],
      extKindPrefixes: [],
      derivedByPrefixes: [derivedByPrefix],
      frameworks: [],
    },
  }
}
