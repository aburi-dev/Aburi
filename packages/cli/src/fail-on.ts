import { isCoreEffectId } from "@aburi/core"
import { type ChangedRoutes, changedRoutes, type RemovedRoute, removedRoutes } from "@aburi/diff"
import { endpointWords } from "@aburi/markdown-projection"
import {
  type ComponentNameChange,
  changesApiOrRoutes,
  changesPublicApi,
  type DiffResult,
  type IR,
  type Symbol as IRSymbol,
  isReachableByName,
  logicChangedOnlyByRenames,
  type ModuleDirectiveChange,
  publicNameChanges,
  representativeSymbol,
  type SymbolChange,
  type SymbolId,
} from "@aburi/types"
import { assertNever } from "./errors"
import { effectsGained, effectsLost } from "./gate-effects"
import { MAX_LISTED } from "./listing"
import { middlewareLossesOf } from "./middleware-gate"

export type FailOnStatusToken =
  | "added"
  | "removed"
  | "removed:duplicate"
  | "changed"
  | "moved"
  | "moved+changed"
  | "dropped-toggled"
  | "dropped-toggled:to-dropped"
  | "dropped-toggled:to-kept"
  | "unknown"

export type FailOnDeltaAxis =
  | "api-changed"
  | "logic-changed"
  | "logic-changed:renamed"
  | "syntax-changed"
  | "shape-changed"
  | "confidence-changed"

type EffectMove = "effect-added" | "effect-removed"

/** Every effect a Symbol gained or lost, or, by id, the ones of one kind: `effect-added:db.write`. */
export type FailOnEffectToken = EffectMove | `${EffectMove}:${string}`

/** What a request meets: the routes, and what runs ahead of them. */
export type FailOnRequestToken = "middleware-removed" | "route-removed" | "route-changed"

export type FailOnToken =
  FailOnStatusToken | FailOnDeltaAxis | FailOnEffectToken | FailOnRequestToken

/** What `--fail-on-scope` leaves every clause to count, each narrowing on its own or both. */
export interface FailOnScope {
  /** Only the changes whose Symbol is not test code. */
  readonly nonTest: boolean
  /**
   * Only the changes whose Symbol its module exports, with every Symbol it is a member of. What a
   * request meets is reached by no name, so the clauses on routes and middleware count it all.
   */
  readonly exported: boolean
}

/** A scope, with the test of whether it counts a change. */
export interface ChangeScope extends FailOnScope {
  includes(change: SymbolChange): boolean
  /** Whether it counts a change of the module at `file` itself. */
  includesModule(file: string): boolean
}

/** The documents a diff compares, whose Symbols say what each module exports and what each serves. */
export interface ComparedDocuments {
  readonly base: IR
  readonly head: IR
}

export const EVERY_CHANGE: ChangeScope = {
  nonTest: false,
  exported: false,
  includes: () => true,
  includesModule: () => true,
}

export interface FailOnClause {
  token: FailOnToken
  threshold: number | null
}

const STATUS_TOKENS: ReadonlySet<FailOnStatusToken> = new Set([
  "added",
  "removed",
  "removed:duplicate",
  "changed",
  "moved",
  "moved+changed",
  "dropped-toggled",
  "dropped-toggled:to-dropped",
  "dropped-toggled:to-kept",
  "unknown",
])

const DELTA_TOKENS: ReadonlySet<FailOnDeltaAxis> = new Set([
  "api-changed",
  "logic-changed",
  "logic-changed:renamed",
  "syntax-changed",
  "shape-changed",
  "confidence-changed",
])

const REQUEST_TOKENS: ReadonlySet<FailOnRequestToken> = new Set([
  "middleware-removed",
  "route-removed",
  "route-changed",
])

const EFFECT_TOKEN = /^(effect-added|effect-removed)(?::(.*))?$/s
/** The ids a plugin may declare: `x-kafka:produce`. */
const EXTENSION_EFFECT_ID = /^x-[a-z][a-z0-9-]*:[a-z][a-z0-9.-]+$/

export class FailOnParseError extends Error {
  readonly value: string
  readonly reason: string
  constructor(value: string, reason: string) {
    super(`--fail-on value "${value}" is invalid: ${reason}`)
    this.name = "FailOnParseError"
    this.value = value
    this.reason = reason
  }
}

export function parseFailOn(value: string): FailOnClause[] {
  const segments = value.split(",").map((segment) => segment.trim())
  if (segments.every((segment) => segment.length === 0)) {
    throw new FailOnParseError(
      value,
      "expected at least one clause; an empty --fail-on value would silently disable the CI gate.",
    )
  }
  return segments.map((segment, index) => {
    const where = segments.length === 1 ? "" : `clause ${index + 1} of ${segments.length}`
    if (segment.length === 0) {
      throw new FailOnParseError(
        value,
        `${where} is empty; remove the extra comma or write the clause.`,
      )
    }
    try {
      return parseSingle(segment)
    } catch (err) {
      if (!(err instanceof ClauseError)) throw err
      throw new FailOnParseError(value, where === "" ? err.message : `${where}: ${err.message}`)
    }
  })
}

class ClauseError extends Error {}

/** The clause `segment` reads as, or null where `parseFailOn` would refuse it. */
export function parseClause(segment: string): FailOnClause | null {
  try {
    return parseSingle(segment)
  } catch (err) {
    if (err instanceof ClauseError) return null
    throw err
  }
}

function parseSingle(segment: string): FailOnClause {
  const colonIdx = findThresholdColon(segment)
  if (colonIdx === -1) {
    const last = segment.lastIndexOf(":")
    const tail = segment.slice(last + 1)
    if (last !== -1 && /^[\d<=>!]/.test(tail) && isToken(segment.slice(0, last))) {
      throw new ClauseError(`threshold must use ">N" form (e.g. changed:>10); got "${tail}"`)
    }
    return { token: parseToken(segment), threshold: null }
  }
  const tokenPart = segment.slice(0, colonIdx)
  const numberPart = segment.slice(colonIdx + 2)
  if (/^[<=>!]/.test(numberPart)) {
    throw new ClauseError(
      `threshold must use ">N" form (e.g. changed:>10); got "${segment.slice(colonIdx + 1)}"`,
    )
  }
  const parsed = Number.parseInt(numberPart, 10)
  if (!Number.isFinite(parsed) || parsed < 0 || String(parsed) !== numberPart) {
    throw new ClauseError(`threshold must be a non-negative integer; got "${numberPart}"`)
  }
  return { token: parseToken(tokenPart), threshold: parsed }
}

function findThresholdColon(segment: string): number {
  const last = segment.lastIndexOf(":")
  if (last === -1) return -1
  if (segment[last + 1] !== ">") return -1
  return last
}

function isToken(raw: string): raw is FailOnToken {
  return (
    STATUS_TOKENS.has(raw as FailOnStatusToken) ||
    DELTA_TOKENS.has(raw as FailOnDeltaAxis) ||
    REQUEST_TOKENS.has(raw as FailOnRequestToken) ||
    isEffectToken(raw)
  )
}

function isEffectToken(raw: string): raw is FailOnEffectToken {
  const id = EFFECT_TOKEN.exec(raw)
  return id !== null && (id[2] === undefined || isEffectId(id[2]))
}

function isEffectId(id: string): boolean {
  return isCoreEffectId(id) || EXTENSION_EFFECT_ID.test(id)
}

function parseToken(raw: string): FailOnToken {
  if (isToken(raw)) return raw
  const [, move, id] = EFFECT_TOKEN.exec(raw) ?? []
  if (move === undefined) throw new ClauseError(`unknown token "${raw}"`)
  // Read as no effect's, an id written wrong would count nothing and pass every diff.
  throw new ClauseError(
    `"${id}" is no effect id; write a core one, such as ${move}:db.write (\`aburi vocab effects\` lists them), or a plugin's, such as ${move}:x-kafka:produce`,
  )
}

export interface ClauseOutcome {
  triggered: boolean
  /** The Symbols counted, or for `route-removed` the routes, the public names and the modules. */
  observed: number
  /** The diff's entries the clause counted, or whose Symbol served a route it counted. */
  changes: readonly SymbolChange[]
  /** The Symbols counted. For `route-changed`, also ones that changed in nothing but their routes. */
  symbols: readonly SymbolId[]
  /** What `api-changed` counts beside Symbols: the names a Component's entry points export. */
  publicNames: readonly ComponentNameChange[]
  /** What `route-removed` counts. */
  routes: readonly RemovedRoute[]
  /** What the clause read of a Symbol, where its id does not say: an effect gained, a route moved. */
  evidence: ReadonlyMap<SymbolId, string>
  /** And the modules that gained or lost a directive, which says where all they export runs. */
  modules: readonly ModuleDirectiveChange[]
}

/** The routes and the middleware are read from `documents`, and their clauses need them. */
export function evaluateClause(
  clause: FailOnClause,
  diff: DiffResult,
  scope: ChangeScope = EVERY_CHANGE,
  documents?: ComparedDocuments,
): ClauseOutcome {
  const counted = { ...NOTHING_COUNTED, ...countedBy(clause.token, diff, scope, documents) }
  const { symbols, publicNames, modules, routes } = counted
  const observed = symbols.length + publicNames.length + modules.length + routes.length
  const triggered = clause.threshold === null ? observed > 0 : observed > clause.threshold
  return { triggered, observed, ...counted }
}

type Counted = Omit<ClauseOutcome, "triggered" | "observed">

const NOTHING_COUNTED: Counted = {
  changes: [],
  symbols: [],
  publicNames: [],
  modules: [],
  routes: [],
  evidence: new Map(),
}

function countedBy(
  token: FailOnToken,
  diff: DiffResult,
  scope: ChangeScope,
  documents: ComparedDocuments | undefined,
): Partial<Counted> {
  if (isEffectToken(token)) {
    const [, move, id] = EFFECT_TOKEN.exec(token) ?? []
    const moved = move === "effect-added" ? effectsGained : effectsLost
    return countedWithEvidence(diff.symbols.filter(scope.includes), (change) =>
      moved(change)
        .filter((effect) => id === undefined || effect.id === id)
        .map((effect) => `${effect.id} ${effect.target}`),
    )
  }
  switch (token) {
    case "middleware-removed": {
      const compared = { ...documentsFor(token, documents), changes: diff.symbols }
      // A guard whose code went to a test is lost to the app it guarded.
      const counted = diff.symbols.filter(
        (change) => !scope.nonTest || baseOf(change).inTestFile !== true,
      )
      return countedWithEvidence(counted, middlewareLossesOf(compared))
    }
    case "route-removed": {
      const compared = { ...documentsFor(token, documents), changes: diff.symbols }
      const routes = removedRoutes(compared).filter(({ symbols }) =>
        symbols.some((symbol) => !scope.nonTest || symbol.inTestFile !== true),
      )
      const servers = new Set(routes.flatMap(({ symbols }) => symbols.map(({ id }) => id)))
      return { routes, changes: diff.symbols.filter((change) => servers.has(baseOf(change).id)) }
    }
    case "route-changed": {
      const compared = { ...documentsFor(token, documents), changes: diff.symbols }
      const moved = changedRoutes(compared).filter(
        ({ after }) => !scope.nonTest || after.inTestFile !== true,
      )
      const servers = new Set(moved.map(({ before }) => before.id))
      return {
        changes: diff.symbols.filter((change) => servers.has(baseOf(change).id)),
        symbols: moved.map(({ after }) => after.id),
        evidence: new Map(moved.map((pair) => [pair.after.id, describeShift(pair)])),
      }
    }
    default: {
      const changes = diff.symbols.filter(
        (change) => scope.includes(change) && counts(token, change),
      )
      const symbols = changes.map((change) => representativeSymbol(change).id)
      if (token !== "api-changed") return { changes, symbols }
      return {
        changes,
        symbols,
        // Every scope keeps these: what a package exports is neither test code nor out of reach.
        publicNames: publicNameChanges(diff).filter(({ change }) => changesPublicApi(change)),
        modules: (diff.moduleDirectives ?? []).filter(({ file }) => scope.includesModule(file)),
      }
    }
  }
}

function countedWithEvidence(
  asked: readonly SymbolChange[],
  read: (change: SymbolChange) => readonly string[],
): Partial<Counted> {
  const changes: SymbolChange[] = []
  const evidence = new Map<SymbolId, string>()
  for (const change of asked) {
    const found = read(change)
    if (found.length === 0) continue
    changes.push(change)
    evidence.set(representativeSymbol(change).id, joinFew(found))
  }
  return { changes, symbols: changes.map((change) => representativeSymbol(change).id), evidence }
}

function documentsFor(
  token: FailOnRequestToken,
  documents: ComparedDocuments | undefined,
): ComparedDocuments {
  if (documents !== undefined) return documents
  throw new TypeError(`${token} reads the compared documents, and none were given.`)
}

/** The id a change's Symbol has in the base, or its own where the base does not hold it. */
/** The base's Symbol of a change, or the one an entry of a single side holds. */
function baseOf(change: SymbolChange): IRSymbol {
  return "before" in change ? change.before : change.symbol
}

export interface TrippedClause {
  clause: FailOnClause
  observed: number
  symbols: readonly SymbolId[]
  changes?: ClauseOutcome["changes"]
  publicNames?: ClauseOutcome["publicNames"]
  routes?: ClauseOutcome["routes"]
  evidence?: ClauseOutcome["evidence"]
  modules?: ClauseOutcome["modules"]
  scope: ChangeScope
  /** The config the clause is written in, as a message names it; absent for one of `--fail-on`. */
  setBy?: string
}

export function evaluateFailOn(
  clauses: readonly FailOnClause[],
  diff: DiffResult,
  scope: ChangeScope = EVERY_CHANGE,
  documents?: ComparedDocuments,
): {
  firstTriggered: TrippedClause | null
  evaluations: ({ clause: FailOnClause } & ClauseOutcome)[]
} {
  const evaluations = clauses.map((clause) => ({
    clause,
    ...evaluateClause(clause, diff, scope, documents),
  }))
  const first = evaluations.find((e) => e.triggered)
  if (first === undefined) return { firstTriggered: null, evaluations }
  const { triggered: _triggered, ...outcome } = first
  return { firstTriggered: { ...outcome, scope }, evaluations }
}

function counts(token: FailOnStatusToken | FailOnDeltaAxis, change: SymbolChange): boolean {
  switch (token) {
    case "added":
    case "changed":
    case "moved":
    case "moved+changed":
    case "dropped-toggled":
    case "unknown":
      return change.status === token
    case "removed":
      return change.status === "removed" && (change.duplicateOf ?? null) === null
    case "removed:duplicate":
      return change.status === "removed" && (change.duplicateOf ?? null) !== null
    case "dropped-toggled:to-dropped":
      return change.status === "dropped-toggled" && change.direction === "to-dropped"
    case "dropped-toggled:to-kept":
      return change.status === "dropped-toggled" && change.direction === "to-kept"
    case "api-changed":
      return "delta" in change && changesApiOrRoutes(change.delta)
    case "logic-changed":
      return deltaMoved(change, "logicChanged") && !logicOnlyRenamed(change)
    case "logic-changed:renamed":
      return deltaMoved(change, "logicChanged") && logicOnlyRenamed(change)
    case "syntax-changed":
      return deltaMoved(change, "syntaxChanged")
    case "shape-changed":
      return deltaMoved(change, "shapeChanged")
    case "confidence-changed":
      return deltaMoved(change, "confidenceChanged")
    default:
      return assertNever(token, "FailOnToken")
  }
}

function deltaMoved(
  change: SymbolChange,
  axis: "logicChanged" | "syntaxChanged" | "shapeChanged" | "confidenceChanged",
): boolean {
  return (
    (change.status === "changed" || change.status === "moved+changed") &&
    change.delta[axis] === true
  )
}

function logicOnlyRenamed(change: SymbolChange): boolean {
  return "delta" in change && logicChangedOnlyByRenames(change.delta)
}

export function uncountedDuplicates(
  clauses: readonly FailOnClause[],
  diff: DiffResult,
  scope: ChangeScope = EVERY_CHANGE,
): readonly SymbolId[] {
  const tokens = new Set(clauses.map((clause) => clause.token))
  if (!tokens.has("removed") || tokens.has("removed:duplicate")) return []
  return countedIds("removed:duplicate", diff, scope)
}

export function uncountedRenames(
  clauses: readonly FailOnClause[],
  diff: DiffResult,
  scope: ChangeScope = EVERY_CHANGE,
): readonly SymbolId[] {
  const tokens = new Set(clauses.map((clause) => clause.token))
  if (!tokens.has("logic-changed") || tokens.has("logic-changed:renamed")) return []
  return countedIds("logic-changed:renamed", diff, scope)
}

/** The route Symbols one side records no endpoint for: a clause on routes is blind to them. */
export interface UnreadRoutes {
  side: keyof ComparedDocuments
  extKind: string
  symbols: number
}

export function unreadRoutes(
  clauses: readonly FailOnClause[],
  documents: ComparedDocuments,
): readonly UnreadRoutes[] {
  if (!clauses.some(({ token }) => token === "route-removed" || token === "route-changed")) {
    return []
  }
  return (["base", "head"] as const).flatMap((side) => {
    const served = documents[side].symbols.filter(({ extKind }) => extKind?.endsWith(":route"))
    const read = new Set(served.flatMap(({ extKind, routes }) => (routes ? [extKind] : [])))
    const unread = new Map<string, number>()
    for (const { extKind } of served) {
      if (extKind && !read.has(extKind)) unread.set(extKind, (unread.get(extKind) ?? 0) + 1)
    }
    return [...unread].map(([extKind, symbols]) => ({ side, extKind, symbols }))
  })
}

function countedIds(
  token: FailOnStatusToken | FailOnDeltaAxis,
  diff: DiffResult,
  scope: ChangeScope,
): readonly SymbolId[] {
  return evaluateClause({ token, threshold: null }, diff, scope).symbols
}

/**
 * The scope with its test. The head decides whether a pair is test code, as it does where the report
 * lists the entry, while either side's export counts, since un-exporting a Symbol is a change to what
 * other modules reach too.
 */
export function changeScope(
  { nonTest, exported: onlyExported }: FailOnScope,
  documents?: ComparedDocuments,
): ChangeScope {
  if (!nonTest && !onlyExported) return EVERY_CHANGE
  const exported = onlyExported ? exportsOf(documents) : null
  const testFiles = nonTest ? testFilesOf(documents) : new Set<string>()
  return {
    nonTest,
    exported: onlyExported,
    includes(change) {
      if (nonTest && representativeSymbol(change).inTestFile === true) return false
      return (
        exported === null ||
        symbolsBySide(change).some(([side, symbol]) => exported[side].has(symbol.id))
      )
    },
    includesModule: (file) => !testFiles.has(file),
  }
}

/** By head path, as a change names the module; the base's where the head declares nothing in the file. */
function testFilesOf(documents: ComparedDocuments | undefined): ReadonlySet<string> {
  if (documents === undefined) return new Set()
  const declared = new Set(documents.head.symbols.map((symbol) => symbol.source.file))
  const symbols = [
    ...documents.head.symbols,
    ...documents.base.symbols.filter((symbol) => !declared.has(symbol.source.file)),
  ]
  return new Set(
    symbols.filter((symbol) => symbol.inTestFile === true).map((symbol) => symbol.source.file),
  )
}

type Exports = Readonly<Record<keyof ComparedDocuments, ReadonlySet<SymbolId>>>

function exportsOf(documents: ComparedDocuments | undefined): Exports {
  if (documents === undefined) {
    throw new TypeError("The exported scope reads the compared documents, and none were given.")
  }
  return { base: exportedSymbols(documents.base), head: exportedSymbols(documents.head) }
}

function symbolsBySide(change: SymbolChange): readonly [keyof ComparedDocuments, IRSymbol][] {
  switch (change.status) {
    case "added":
      return [["head", change.symbol]]
    case "removed":
      return [["base", change.symbol]]
    case "unknown":
      return [[change.absentFrom === "head" ? "base" : "head", change.symbol]]
    default:
      return [
        ["base", change.before],
        ["head", change.after],
      ]
  }
}

function exportedSymbols(ir: IR): ReadonlySet<SymbolId> {
  const visibility = new Map(ir.symbols.map((symbol) => [symbol.id, symbol.visibility]))
  return new Set(
    ir.symbols
      .filter((symbol) => isReachableByName(symbol, (id) => visibility.get(id)))
      .map((symbol) => symbol.id),
  )
}

export function formatClause(clause: FailOnClause): string {
  return clause.threshold === null ? clause.token : `${clause.token}:>${clause.threshold}`
}

/** The clause as the message naming it writes it: by the flag, or by the config that holds it. */
export function gateClause({ clause, setBy }: Pick<TrippedClause, "clause" | "setBy">): string {
  const rendered = formatClause(clause)
  return setBy === undefined ? `--fail-on ${rendered}` : `diff.failOn ${rendered} (${setBy})`
}

export function formatTriggered(tripped: TrippedClause): string {
  const {
    clause,
    observed,
    symbols,
    publicNames = [],
    modules = [],
    routes = [],
    evidence,
    scope,
  } = tripped
  const counted = [
    ...publicNames.map(formatPublicName),
    ...modules.map(formatModule),
    ...routes.map(formatRemovedRoute),
    ...symbols.map((id) => {
      const read = evidence?.get(id)
      return read === undefined ? id : `${id} (${read})`
    }),
  ]
  const named = counted.slice(0, MAX_LISTED).map((line) => `  ${line}`)
  const unnamed = counted.length - named.length
  const onlyExported = scope.exported && !REQUEST_TOKENS.has(clause.token as FailOnRequestToken)
  const where = `${onlyExported ? " among exported Symbols" : ""}${scope.nonTest ? " outside test files" : ""}`
  return [
    `${gateClause(tripped)} tripped (observed: ${observed} ${clause.token}${where})`,
    ...named,
    ...(unnamed > 0 ? [`  … and ${unnamed} more`] : []),
  ].join("\n")
}

function formatPublicName({ component, change }: ComponentNameChange): string {
  const { before, after, file, baseFile } = change
  const did = after === undefined ? "lost" : before === undefined ? "gained" : "led elsewhere"
  const from = after === undefined ? (baseFile ?? file) : file
  return `${component} export ${(after ?? before)?.name} ${did} (${from})`
}

function formatRemovedRoute({ route, symbols }: RemovedRoute): string {
  return `${endpointWords(route)} (${joinFew(symbols.map(({ id }) => id))})`
}

function describeShift({ lost, gained }: ChangedRoutes): string {
  const words = (routes: ChangedRoutes["lost"]) =>
    joinFew(routes.map((route) => endpointWords(route)))
  return `${words(lost)} → ${words(gained)}`
}

const FEW = 3

function joinFew(items: readonly string[]): string {
  const rest = items.length - FEW
  return `${items.slice(0, FEW).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`
}

function formatModule({ file, added, removed }: ModuleDirectiveChange): string {
  const did = [
    ...removed.map((directive) => `lost "${directive}"`),
    ...added.map((directive) => `gained "${directive}"`),
  ]
  return `${file} ${did.join(", ")}`
}
