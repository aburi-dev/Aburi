import { groupBy, logicNamesNothing, logicShapeFingerprint, ZERO_FINGERPRINT } from "@aburi/core"
import type { Symbol as IRSymbol, SymbolId } from "@aburi/types"
import { createNameScorer, type NameScorer } from "../similarity"
import { pairsOfNearNames } from "./near-names"
import {
  languageAndKind,
  type StageResult,
  type SymbolPair,
  saysEnoughToPair,
  stageResult,
  unpaired,
} from "./pairing"

export function matchStageLogicFingerprint(
  remainingBase: readonly IRSymbol[],
  remainingHead: readonly IRSymbol[],
): StageResult {
  const baseGroups = groupByLogic(remainingBase)
  const headGroups = groupByLogic(remainingHead)
  const scorer = createNameScorer()
  const matched: SymbolPair[] = []
  for (const [key, heads] of headGroups) {
    const bases = baseGroups.get(key)
    if (bases === undefined) continue
    matched.push(...pairWithinLogicGroup(bases.symbols, heads.symbols, scorer, heads.evidenceless))
  }
  return stageResult(matched, remainingBase, remainingHead)
}

interface LogicGroup {
  evidenceless: boolean
  symbols: IRSymbol[]
}

/**
 * Deduplicating N identical helpers into one pairs one of them, so the other N−1 are removed while a
 * head Symbol still holds their body. Unrelated bodies share a logic fingerprint often enough (one
 * `if (x === null) throw new Error(…)` guard is one), so the syntax must agree as well. An `extKind`
 * says a plugin read the Symbol's role from outside its body (a route's path, a decorator, the route
 * file), which a survivor with the same body does not carry.
 */
export function survivorsOf(
  removed: readonly IRSymbol[],
  head: readonly IRSymbol[],
): ReadonlyMap<SymbolId, SymbolId> {
  const candidates = removed.filter(
    (symbol) => symbol.extKind === null && carriesLogic(symbol) && !logicNamesNothing(symbol),
  )
  const logics = new Set(candidates.map((symbol) => symbol.fingerprint.logic))
  const heads = groupBy(
    head.filter((symbol) => carriesLogic(symbol) && logics.has(symbol.fingerprint.logic)),
    (symbol) => logicKey(symbol, false),
  )
  const scorer = createNameScorer()
  const survivors = new Map<SymbolId, SymbolId>()
  for (const symbol of candidates) {
    const sameBody = (heads.get(logicKey(symbol, false)) ?? []).filter(
      (head) => head.fingerprint.syntax === symbol.fingerprint.syntax && standsInFor(head, symbol),
    )
    const survivor = closestNameTo(symbol, sameBody, scorer)
    if (survivor !== undefined) survivors.set(symbol.id, survivor.id)
  }
  return survivors
}

// A body kept only in a test or a generated file no longer ships, so it stands in for a removal
// from a file of the same origin alone; one kept in authored code stands in for any.
function standsInFor(survivor: IRSymbol, removed: IRSymbol): boolean {
  if (isAuthored(survivor)) return true
  return (
    (survivor.inTestFile === true) === (removed.inTestFile === true) &&
    (survivor.inGeneratedFile === true) === (removed.inGeneratedFile === true)
  )
}

function isAuthored(symbol: IRSymbol): boolean {
  return symbol.inTestFile !== true && symbol.inGeneratedFile !== true
}

function carriesLogic(symbol: IRSymbol): boolean {
  return !symbol.dropped && symbol.fingerprint.logic !== ZERO_FINGERPRINT
}

function logicKey(symbol: IRSymbol, evidenceless: boolean): string {
  const logic = evidenceless ? logicShapeFingerprint(symbol) : symbol.fingerprint.logic
  return JSON.stringify([languageAndKind(symbol), logic, evidenceless])
}

function groupByLogic(symbols: readonly IRSymbol[]): Map<string, LogicGroup> {
  const groups = new Map<string, LogicGroup>()
  for (const symbol of symbols) {
    if (!carriesLogic(symbol)) continue
    const evidenceless = logicNamesNothing(symbol)
    const key = logicKey(symbol, evidenceless)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, { evidenceless, symbols: [symbol] })
    else group.symbols.push(symbol)
  }
  return groups
}

function pairWithinLogicGroup(
  bases: readonly IRSymbol[],
  heads: readonly IRSymbol[],
  scorer: NameScorer,
  evidenceless: boolean,
): SymbolPair[] {
  const byName = (base: readonly IRSymbol[], head: readonly IRSymbol[]): SymbolPair[] =>
    pairsOfNearNames(base, head, scorer).map((pair) => ({
      ...pair,
      rationale: "logic-fingerprint+name-disambiguation",
    }))
  if (evidenceless) {
    return byName(
      bases.filter(({ name }) => saysEnoughToPair(name)),
      heads.filter(({ name }) => saysEnoughToPair(name)),
    )
  }
  const matched = bases.length === 1 ? [] : byName(bases, heads)
  const { remainingBase, remainingHead } = unpaired(matched, bases, heads)
  const [lone, ...others] = remainingBase
  if (lone === undefined || others.length > 0) return matched
  const head = closestNameTo(lone, remainingHead, scorer)
  if (head === undefined) return matched
  return [...matched, { base: lone, head, rationale: "logic-fingerprint" }]
}

function closestNameTo(
  base: IRSymbol,
  heads: readonly IRSymbol[],
  scorer: NameScorer,
): IRSymbol | undefined {
  let best: { head: IRSymbol; score: number } | undefined
  for (const head of heads) {
    const score = scorer.name(base.name, head.name)
    if (best === undefined || score > best.score) {
      best = { head, score }
      continue
    }
    if (score === best.score && head.id < best.head.id) best = { head, score }
  }
  return best?.head
}
