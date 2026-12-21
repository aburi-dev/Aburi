import type { Symbol as IRSymbol, SymbolId } from "@aburi/types"
import { atLeast, WHOLE } from "../ratio"
import { signatureSimilarityRatio } from "../signature"
import type { ScoredPair, SymbolPair } from "./pairing"

/**
 * The pairs among Symbols whose names say too little to pair on that their callers pair instead:
 * every caller of the base Symbol that an earlier stage paired calls, on the head side, the one
 * remaining head Symbol of the same name, kind and signature, and no other base Symbol's callers
 * lead to it.
 */
export function pairsFollowedByCallers(
  base: readonly IRSymbol[],
  head: readonly IRSymbol[],
  paired: readonly SymbolPair[],
): ScoredPair[] {
  if (base.length === 0 || head.length === 0) return []
  const callers = callersByCallee(paired)
  const heads = new Map<string, IRSymbol[]>()
  for (const symbol of head) appendTo(heads, nameAndKind(symbol), symbol)
  const followed = new Map<SymbolId, IRSymbol[]>()
  const targets = new Map<SymbolId, IRSymbol>()
  for (const symbol of base) {
    const target = followedHead(symbol, callers.get(symbol.id) ?? [], heads)
    if (target === null) continue
    targets.set(target.id, target)
    appendTo(followed, target.id, symbol)
  }
  const pairs: ScoredPair[] = []
  for (const [targetId, sources] of followed) {
    const [only, ...others] = sources
    const target = targets.get(targetId)
    if (only === undefined || others.length > 0 || target === undefined) continue
    pairs.push({ base: only, head: target, score: 1 })
  }
  return pairs
}

function followedHead(
  symbol: IRSymbol,
  callers: readonly SymbolPair[],
  heads: ReadonlyMap<string, readonly IRSymbol[]>,
): IRSymbol | null {
  if (callers.length === 0 || !hasSignature(symbol)) return null
  const reached = (heads.get(nameAndKind(symbol)) ?? []).filter(
    (candidate) =>
      hasSignature(candidate) &&
      atLeast(signatureSimilarityRatio(symbol.signature, candidate.signature), WHOLE) &&
      callers.every(({ head }) => head.calls.some((call) => call.resolved === candidate.id)),
  )
  const [only, ...others] = reached
  return only === undefined || others.length > 0 ? null : only
}

/** Each pair whose base calls a Symbol, under that Symbol's id, once per callee. */
function callersByCallee(paired: readonly SymbolPair[]): Map<SymbolId, SymbolPair[]> {
  const callers = new Map<SymbolId, SymbolPair[]>()
  for (const pair of paired) {
    const callees = new Set<SymbolId>()
    for (const call of pair.base.calls) {
      if (call.resolved !== null && call.resolved !== undefined) callees.add(call.resolved)
    }
    for (const callee of callees) appendTo(callers, callee, pair)
  }
  return callers
}

function appendTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const values = map.get(key)
  if (values === undefined) map.set(key, [value])
  else values.push(value)
}

// A Symbol with no signature is refused by name and signature alike, so its callers cannot speak for it.
function hasSignature(symbol: IRSymbol): boolean {
  return symbol.signature !== null && symbol.signature !== undefined
}

function nameAndKind(symbol: IRSymbol): string {
  return `${symbol.kind}\0${symbol.name}`
}
