import {
  type DiffResult,
  type IR,
  type Symbol as IRSymbol,
  logicChangedOnlyByRenames,
  representativeSymbol,
  type SymbolChange,
  type SymbolId,
} from "@aburi/types"
import { assertNever } from "./errors"
import { MAX_LISTED } from "./listing"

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

export type FailOnToken = FailOnStatusToken | FailOnDeltaAxis

/** What `--fail-on-scope` leaves every clause to count, each narrowing on its own or both. */
export interface FailOnScope {
  /** Only the changes whose Symbol is not test code. */
  readonly nonTest: boolean
  /** Only the changes whose Symbol its module exports, with every Symbol it is a member of. */
  readonly exported: boolean
}

/** A scope, with the test of whether it counts a change. */
export interface ChangeScope extends FailOnScope {
  includes(change: SymbolChange): boolean
}

/** The documents a diff compares, whose Symbols say what each module exports. */
export interface ComparedDocuments {
  readonly base: IR
  readonly head: IR
}

export const EVERY_CHANGE: ChangeScope = {
  nonTest: false,
  exported: false,
  includes: () => true,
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

export class FailOnParseError extends Error {
  readonly value: string
  constructor(value: string, reason: string) {
    super(`--fail-on value "${value}" is invalid: ${reason}`)
    this.name = "FailOnParseError"
    this.value = value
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
  return STATUS_TOKENS.has(raw as FailOnStatusToken) || DELTA_TOKENS.has(raw as FailOnDeltaAxis)
}

function parseToken(raw: string): FailOnToken {
  if (isToken(raw)) return raw
  throw new ClauseError(`unknown token "${raw}"`)
}

export interface ClauseOutcome {
  triggered: boolean
  observed: number
  symbols: readonly SymbolId[]
}

export function evaluateClause(
  clause: FailOnClause,
  diff: DiffResult,
  scope: ChangeScope = EVERY_CHANGE,
): ClauseOutcome {
  const symbols = countedIds(clause.token, diff, scope)
  const observed = symbols.length
  const triggered = clause.threshold === null ? observed > 0 : observed > clause.threshold
  return { triggered, observed, symbols }
}

export interface TrippedClause {
  clause: FailOnClause
  observed: number
  symbols: readonly SymbolId[]
  scope: ChangeScope
}

export function evaluateFailOn(
  clauses: readonly FailOnClause[],
  diff: DiffResult,
  scope: ChangeScope = EVERY_CHANGE,
): {
  firstTriggered: TrippedClause | null
  evaluations: ({ clause: FailOnClause } & ClauseOutcome)[]
} {
  const evaluations = clauses.map((clause) => ({ clause, ...evaluateClause(clause, diff, scope) }))
  const first = evaluations.find((e) => e.triggered)
  return {
    firstTriggered:
      first === undefined
        ? null
        : { clause: first.clause, observed: first.observed, symbols: first.symbols, scope },
    evaluations,
  }
}

function counts(token: FailOnToken, change: SymbolChange): boolean {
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
      return deltaMoved(change, "apiChanged")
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
  axis: "apiChanged" | "logicChanged" | "syntaxChanged" | "shapeChanged" | "confidenceChanged",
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
): SymbolId[] {
  const tokens = new Set(clauses.map((clause) => clause.token))
  if (!tokens.has("removed") || tokens.has("removed:duplicate")) return []
  return countedIds("removed:duplicate", diff, scope)
}

export function uncountedRenames(
  clauses: readonly FailOnClause[],
  diff: DiffResult,
  scope: ChangeScope = EVERY_CHANGE,
): SymbolId[] {
  const tokens = new Set(clauses.map((clause) => clause.token))
  if (!tokens.has("logic-changed") || tokens.has("logic-changed:renamed")) return []
  return countedIds("logic-changed:renamed", diff, scope)
}

function countedIds(token: FailOnToken, diff: DiffResult, scope: ChangeScope): SymbolId[] {
  return countedChanges(token, diff, scope).map((change) => representativeSymbol(change).id)
}

export function countedChanges(
  token: FailOnToken,
  diff: DiffResult,
  scope: ChangeScope,
): SymbolChange[] {
  return diff.symbols.filter((change) => scope.includes(change) && counts(token, change))
}

/**
 * The scope with its test. The head decides whether a pair is test code, as it does where the report
 * lists the entry, while either side's export counts, since un-exporting a Symbol is a change to what
 * other modules reach too.
 */
export function changeScope(scope: FailOnScope, documents?: ComparedDocuments): ChangeScope {
  if (!scope.nonTest && !scope.exported) return EVERY_CHANGE
  const exported = scope.exported ? exportsOf(documents) : null
  return {
    ...scope,
    includes(change) {
      if (scope.nonTest && representativeSymbol(change).inTestFile === true) return false
      return (
        exported === null ||
        symbolsBySide(change).some(([side, symbol]) => exported[side].has(symbol.id))
      )
    },
  }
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

const MEMBER_SEPARATOR = /\.|::/g

/**
 * The Symbols code outside their module can reach by name: each `public` one whose every enclosing
 * Symbol, the class or object it is a member of, is `public` too.
 */
function exportedSymbols(ir: IR): ReadonlySet<SymbolId> {
  const visibility = new Map<string, IRSymbol["visibility"]>(
    ir.symbols.map((symbol) => [symbol.id, symbol.visibility]),
  )
  const exported = new Set<SymbolId>()
  for (const symbol of ir.symbols) {
    if (symbol.visibility !== "public") continue
    // A file path holds no `#`, so the first one ends it.
    const file = symbol.id.slice(0, symbol.id.indexOf("#") + 1)
    const enclosing = [...symbol.name.matchAll(MEMBER_SEPARATOR)].map((separator) =>
      symbol.name.slice(0, separator.index),
    )
    const reachable = enclosing.every((owner) => {
      const owned = visibility.get(`${file}${owner}`)
      return owned === undefined || owned === "public"
    })
    if (reachable) exported.add(symbol.id)
  }
  return exported
}

export function formatClause(clause: FailOnClause): string {
  return clause.threshold === null ? clause.token : `${clause.token}:>${clause.threshold}`
}

export function formatTriggered({ clause, observed, symbols, scope }: TrippedClause): string {
  const rendered = formatClause(clause)
  const named = symbols.slice(0, MAX_LISTED).map((id) => `  ${id}`)
  const unnamed = symbols.length - named.length
  const where = `${scope.exported ? " among exported Symbols" : ""}${scope.nonTest ? " outside test files" : ""}`
  return [
    `--fail-on ${rendered} tripped (observed: ${observed} ${clause.token}${where})`,
    ...named,
    ...(unnamed > 0 ? [`  … and ${unnamed} more`] : []),
  ].join("\n")
}
