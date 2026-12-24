import { groupBy } from "@aburi/core"
import type { Symbol as IRSymbol, SymbolId } from "@aburi/types"
import { appendTo } from "../collections"
import { atLeast, WHOLE } from "../ratio"
import { signatureSimilarityRatio } from "../signature"
import { languageAndKind, type ScoredPair, type SymbolPair } from "./pairing"

/**
 * The pairs among Symbols whose names say too little to pair on that their callers pair instead:
 * every caller of the base Symbol that an earlier stage paired calls, on the head side, the one
 * remaining head Symbol of the same language, kind, name and signature, and no paired caller of
 * another base Symbol of that language, kind and name calls it.
 */
export function pairsFollowedByCallers(
  base: readonly IRSymbol[],
  head: readonly IRSymbol[],
  paired: readonly SymbolPair[],
): ScoredPair[] {
  if (base.length === 0 || head.length === 0) return []
  const callers = callersByCallee(paired)
  const heads = groupBy(head, declaredAs)
  // A head two bases' callers reach is a merge, whichever of them the callers all reach.
  const reachedFrom = new Map<SymbolId, SymbolId[]>()
  for (const symbol of base) {
    const called = new Set((callers.get(symbol.id) ?? []).flatMap(({ head }) => callees(head)))
    for (const candidate of heads.get(declaredAs(symbol)) ?? []) {
      if (called.has(candidate.id)) appendTo(reachedFrom, candidate.id, symbol.id)
    }
  }
  const pairs: ScoredPair[] = []
  for (const symbol of base) {
    const target = followedHead(symbol, callers.get(symbol.id) ?? [], heads)
    if (target === null || (reachedFrom.get(target.id) ?? []).length > 1) continue
    pairs.push({ base: symbol, head: target, score: 1 })
  }
  return pairs
}

function followedHead(
  symbol: IRSymbol,
  callers: readonly SymbolPair[],
  heads: ReadonlyMap<string, readonly IRSymbol[]>,
): IRSymbol | null {
  if (callers.length === 0 || !hasSignature(symbol)) return null
  const reached = (heads.get(declaredAs(symbol)) ?? []).filter(
    (candidate) =>
      hasSignature(candidate) &&
      atLeast(signatureSimilarityRatio(symbol.signature, candidate.signature), WHOLE) &&
      callers.every(({ head }) => head.calls.some((call) => call.resolved === candidate.id)),
  )
  const [only, ...others] = reached
  return only === undefined || others.length > 0 ? null : only
}

function callersByCallee(paired: readonly SymbolPair[]): Map<SymbolId, SymbolPair[]> {
  const callers = new Map<SymbolId, SymbolPair[]>()
  for (const pair of paired) {
    for (const callee of new Set(callees(pair.base))) appendTo(callers, callee, pair)
  }
  return callers
}

function callees(symbol: IRSymbol): SymbolId[] {
  return symbol.calls.flatMap((call) =>
    call.resolved === null || call.resolved === undefined ? [] : [call.resolved],
  )
}

// A Symbol with no signature is refused by name and signature alike, so its callers cannot speak for it.
function hasSignature(symbol: IRSymbol): boolean {
  return symbol.signature !== null && symbol.signature !== undefined
}

function declaredAs(symbol: IRSymbol): string {
  return `${languageAndKind(symbol)}\0${symbol.name}`
}
