import { compareCodeUnit, groupBy } from "@aburi/core"
import type { Symbol as IRSymbol } from "@aburi/types"
import { appendTo } from "../collections"
import { quotient, type Ratio } from "../ratio"
import type { NameScorer } from "../similarity"
import { acceptInScoreOrder, type Endpoints, type ScoredPair, unpaired } from "./pairing"

const NEAR: Ratio = { numerator: 17, denominator: 20 }

/**
 * The pairs of names at least 0.85 alike, the closest first and ties to the lower ids. Names of the
 * same words are paired off without being scored: a directory that moved holds thousands.
 */
export function pairsOfNearNames(
  bases: readonly IRSymbol[],
  heads: readonly IRSymbol[],
  scorer: NameScorer,
): readonly Endpoints[] {
  const same = pairsOfSameWords(bases, heads, scorer)
  const { remainingBase, remainingHead } = unpaired(same, bases, heads)
  return [...same, ...acceptInScoreOrder(scoredPairs(remainingBase, remainingHead, scorer)).pairs]
}

function pairsOfSameWords(
  bases: readonly IRSymbol[],
  heads: readonly IRSymbol[],
  scorer: NameScorer,
): Endpoints[] {
  const wordsOf = ({ name }: IRSymbol): string =>
    [...scorer.tokens(name)].sort(compareCodeUnit).join(" ")
  const headsOf = groupBy(inIdOrder(heads), wordsOf)
  const pairs: Endpoints[] = []
  for (const [words, alike] of groupBy(inIdOrder(bases), wordsOf)) {
    const counterparts = headsOf.get(words) ?? []
    for (const [position, base] of alike.entries()) {
      const head = counterparts[position]
      if (head === undefined) break
      pairs.push({ base, head })
    }
  }
  return pairs
}

/** Only a pair sharing one of both names' telling tokens can be near, so no other is scored. */
function scoredPairs(
  bases: readonly IRSymbol[],
  heads: readonly IRSymbol[],
  scorer: NameScorer,
): ScoredPair[] {
  const uses = new Map<string, number>()
  for (const { name } of bases) {
    for (const token of scorer.tokens(name)) uses.set(token, (uses.get(token) ?? 0) + 1)
  }
  const rarestFirst = (a: string, b: string): number =>
    (uses.get(a) ?? 0) - (uses.get(b) ?? 0) || compareCodeUnit(a, b)
  const tellingTokens = ({ name }: IRSymbol): readonly string[] => {
    const tokens = [...scorer.tokens(name)].sort(rarestFirst)
    return tokens.slice(0, tokens.length - tokensANearNameShares(tokens.length) + 1)
  }
  const basesByToken = new Map<string, IRSymbol[]>()
  for (const base of bases) {
    for (const token of tellingTokens(base)) appendTo(basesByToken, token, base)
  }
  const pairs: ScoredPair[] = []
  for (const head of heads) {
    const reached = new Set(tellingTokens(head).flatMap((token) => basesByToken.get(token) ?? []))
    for (const base of reached) {
      const score = scorer.name(base.name, head.name)
      if (score >= quotient(NEAR)) pairs.push({ base, head, score })
    }
  }
  return pairs
}

/**
 * The least a name of `size` tokens shares with a near one. With both names' tokens in one order,
 * the two then agree on one of the first `size - shared + 1`, and rarest first is the order that
 * reaches the fewest names.
 */
function tokensANearNameShares(size: number): number {
  return Math.ceil((size * NEAR.numerator) / NEAR.denominator)
}

function inIdOrder(symbols: readonly IRSymbol[]): IRSymbol[] {
  return [...symbols].sort((a, b) => compareCodeUnit(a.id, b.id))
}
