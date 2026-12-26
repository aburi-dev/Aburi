import {
  type Symbol as IRSymbol,
  type Logger,
  lastSegment,
  thresholdInHundredths,
} from "@aburi/types"
import { DiffError } from "../errors"
import { atLeast, quotient, type Ratio, WHOLE, weightedMean } from "../ratio"
import { signatureSimilarityRatio } from "../signature"
import { createNameScorer, type NameScorer, tokenizeName } from "../similarity"
import { pairsFollowedByCallers } from "./followed-by-callers"
import { type OwnerRefusal, pairOwnersThroughMembers } from "./owners"
import {
  type Assignment,
  acceptInScoreOrder,
  languageAndKind,
  type ScoredPair,
  type StageResult,
  type SymbolPair,
  saysEnoughToPair,
  stageResult,
  unclaimed,
} from "./pairing"

export interface NameSignatureOptions {
  /**
   * What the earlier stages paired, which says where an owner's members went and where the callers
   * of a name of one word now lead.
   */
  paired: readonly SymbolPair[]
  /**
   * The score every pair must reach in place of the threshold the head's member name chooses, as
   * `nameSignatureThreshold` reads it; absent or null keeps that one.
   */
  threshold?: Ratio | null
  logger?: Logger
}

/** A configured threshold leaving more candidate pairs than this is refused before it runs the heap out. */
export const NAME_SIGNATURE_CANDIDATE_LIMIT = 1_000_000

export function matchStageNameSignature(
  remainingBase: readonly IRSymbol[],
  remainingHead: readonly IRSymbol[],
  { paired, threshold, logger }: NameSignatureOptions,
): StageResult {
  const configured = threshold === undefined || threshold === null ? null : rowAt(threshold)
  const rowOf = (qname: string): Row => configured ?? rowFor(qname)
  const unread: { symbol: IRSymbol; why: string }[] = []
  const shortNamed: Record<"base" | "head", IRSymbol[]> = { base: [], head: [] }
  const compared = (symbol: IRSymbol, side: "base" | "head"): boolean => {
    if (symbol.dropped) return false
    const why = ruleRefusing(symbol)
    if (why === undefined) return true
    if (why === SAYS_TOO_LITTLE) shortNamed[side].push(symbol)
    if (logger !== undefined) unread.push({ symbol, why })
    return false
  }
  const buckets = new Map<string, Bucket>()
  for (const baseSymbol of remainingBase) {
    if (!compared(baseSymbol, "base")) continue
    const bucket: Bucket = buckets.get(languageAndKind(baseSymbol)) ?? {
      members: [],
      byToken: new Map(),
      visited: new Int32Array(0),
      walks: 0,
    }
    const position = bucket.members.length
    bucket.members.push(baseSymbol)
    for (const token of memberTokens(baseSymbol.name)) {
      const sharing = bucket.byToken.get(token) ?? []
      sharing.push(position)
      bucket.byToken.set(token, sharing)
    }
    buckets.set(languageAndKind(baseSymbol), bucket)
  }
  for (const bucket of buckets.values()) bucket.visited = new Int32Array(bucket.members.length)
  const scorer = createNameScorer()
  const candidates: ScoredPair[] = []
  for (const headSymbol of remainingHead) {
    if (!compared(headSymbol, "head")) continue
    const bucket = buckets.get(languageAndKind(headSymbol))
    if (bucket === undefined) continue
    const row = rowOf(headSymbol.name)
    for (const baseSymbol of basesWithin(bucket, headSymbol, row)) {
      collectCandidate(baseSymbol, headSymbol, scorer, row, candidates)
      if (configured !== null && candidates.length > NAME_SIGNATURE_CANDIDATE_LIMIT) {
        throw tooManyCandidates(configured.threshold)
      }
    }
  }
  candidates.push(...pairsFollowedByCallers(shortNamed.base, shortNamed.head, paired))
  const assignment = acceptInScoreOrder(candidates)
  const scored: SymbolPair[] = assignment.pairs.map(({ base, head }) => ({
    base,
    head,
    rationale: "name-signature",
  }))
  const owners = pairOwnersThroughMembers(
    [...paired, ...scored],
    unclaimed(remainingBase, assignment.baseIds),
    unclaimed(remainingHead, assignment.headIds),
  )
  if (logger !== undefined) {
    // Written once the owners are settled, so a line still stands for an entry left unpaired.
    const pairedAnyway = new Set(
      [...scored, ...owners.matched].flatMap((pair) => [pair.base.id, pair.head.id]),
    )
    for (const { symbol, why } of unread) {
      if (pairedAnyway.has(symbol.id)) continue
      logger.debug(`diff/stage4: ${symbol.id} is not compared by name: ${why}`)
    }
    traceGateRefusals(buckets, remainingHead, assignment, { scorer, rowOf }, logger)
    for (const refusal of owners.refusals) logger.debug(ownerRefusalLine(refusal))
  }
  return stageResult([...scored, ...owners.matched], remainingBase, remainingHead)
}

function ownerRefusalLine(refusal: OwnerRefusal): string {
  if (refusal.rule === "split") {
    return `diff/stage4: ${refusal.base.id} is not paired through its members: they did not all pair into one owner`
  }
  const why =
    refusal.rule === "names"
      ? "their names do not correspond"
      : "the head also holds members paired from elsewhere"
  return `diff/stage4: ${refusal.base.id} and ${refusal.head.id} are not paired through their members: ${why}`
}

function collectCandidate(
  base: IRSymbol,
  head: IRSymbol,
  scorer: NameScorer,
  row: Row,
  candidates: ScoredPair[],
): void {
  const member = scorer.member(base.name, head.name)
  if (!atLeast(member, row.memberFloor)) return
  if (!scorer.ownersCompatible(base.name, head.name)) return
  const score = scoreOf(member, base, head)
  if (atLeast(score, row.threshold)) candidates.push({ base, head, score: quotient(score) })
}

// Run after acceptance, so a line names two Symbols that both reach stage 5 unpaired rather than a
// pair either of whose Symbols paired elsewhere.
function traceGateRefusals(
  buckets: ReadonlyMap<string, Bucket>,
  remainingHead: readonly IRSymbol[],
  assignment: Assignment,
  { scorer, rowOf }: { scorer: NameScorer; rowOf: (qname: string) => Row },
  logger: Logger,
): void {
  for (const head of remainingHead) {
    if (head.dropped || assignment.headIds.has(head.id)) continue
    if (ruleRefusing(head) !== undefined) continue
    const bucket = buckets.get(languageAndKind(head))
    if (bucket === undefined) continue
    const row = rowOf(head.name)
    for (const base of basesWithin(bucket, head, row)) {
      if (assignment.baseIds.has(base.id)) continue
      const member = scorer.member(base.name, head.name)
      if (!atLeast(member, row.memberFloor)) continue
      const score = scoreOf(member, base, head)
      const reaches = atLeast(score, row.threshold)
      const owned = scorer.ownersCompatible(base.name, head.name)
      const refused = (why: string) =>
        logger.debug(`diff/stage4: ${base.id} and ${head.id} are not paired: ${why}`)
      if (reaches && !owned) refused("their owners do not correspond")
      if (!reaches && owned && sameMember(base, head)) refused(scoredUnder(score, row.threshold))
    }
  }
}

/** Rounded down, so that a score short of a threshold in hundredths never reads as reaching it. */
function scoredUnder(score: Ratio, threshold: Ratio): string {
  const hundredths = Math.floor((score.numerator * 100) / score.denominator)
  return `they scored ${hundredths / 100}, under ${quotient(threshold)}`
}

function sameMember(base: IRSymbol, head: IRSymbol): boolean {
  return lastSegment(base.name) === lastSegment(head.name)
}

function scoreOf(member: Ratio, base: IRSymbol, head: IRSymbol): Ratio {
  return weightedMean([
    { weight: MEMBER_WEIGHT, value: member },
    {
      weight: SIGNATURE_WEIGHT,
      value: signatureSimilarityRatio(base.signature ?? null, head.signature ?? null),
    },
    { weight: OWNER_WEIGHT, value: OWNER_AXIS_SATISFIED },
  ])
}

const SAYS_TOO_LITTLE = "its name says too little to pair on"
const NO_SIGNATURE = "it has no signature, and a name alone does not pair"

function ruleRefusing(symbol: IRSymbol): string | undefined {
  if (!saysEnoughToPair(symbol.name)) return SAYS_TOO_LITTLE
  if (symbol.signature === null || symbol.signature === undefined) return NO_SIGNATURE
  return undefined
}

interface Bucket {
  readonly members: IRSymbol[]
  readonly byToken: Map<string, number[]>
  visited: Int32Array
  walks: number
}

// Above a zero floor a pair must share a member token; at or below it, one sharing none can pair.
function basesWithin(bucket: Bucket, head: IRSymbol, row: Row): readonly IRSymbol[] {
  return row.memberFloor.numerator > 0 ? basesSharingAToken(bucket, head) : bucket.members
}

function basesSharingAToken(bucket: Bucket, head: IRSymbol): readonly IRSymbol[] {
  const tokens = memberTokens(head.name)
  let reach = 0
  for (const token of tokens) reach += bucket.byToken.get(token)?.length ?? 0
  if (reach >= bucket.members.length) return bucket.members
  bucket.walks++
  const reached: IRSymbol[] = []
  for (const token of tokens) {
    for (const position of bucket.byToken.get(token) ?? []) {
      if (bucket.visited[position] === bucket.walks) continue
      bucket.visited[position] = bucket.walks
      const base = bucket.members[position]
      if (base !== undefined) reached.push(base)
    }
  }
  return reached
}

const NO_MEMBER_TOKENS = " none"

function memberTokens(qname: string): readonly string[] {
  const tokens = tokenizeName(lastSegment(qname))
  return tokens.length === 0 ? [NO_MEMBER_TOKENS] : tokens
}

const MEMBER_WEIGHT = 5
const SIGNATURE_WEIGHT = 3
const OWNER_WEIGHT = 2
const OTHER_AXES_WEIGHT = SIGNATURE_WEIGHT + OWNER_WEIGHT
const TOTAL_WEIGHT = MEMBER_WEIGHT + OTHER_AXES_WEIGHT

const OWNER_AXIS_SATISFIED = WHOLE

interface Row {
  readonly threshold: Ratio
  readonly memberFloor: Ratio
}

function rowAt(threshold: Ratio): Row {
  return {
    threshold,
    memberFloor: {
      numerator: TOTAL_WEIGHT * threshold.numerator - OTHER_AXES_WEIGHT * threshold.denominator,
      denominator: MEMBER_WEIGHT * threshold.denominator,
    },
  }
}

const EXACT_MATCH_ONLY = rowAt(WHOLE)
const TWO_TOKEN_THRESHOLD = rowAt({ numerator: 19, denominator: 20 })
const DEFAULT_THRESHOLD = rowAt({ numerator: 17, denominator: 20 })

export function nameSignatureThreshold(threshold: number): Ratio {
  const hundredths = thresholdInHundredths(threshold)
  if (hundredths === undefined) {
    throw new DiffError(
      `nameSignatureThreshold must be a number from 0 to 1 in hundredths, at most two decimal places; got ${String(threshold)}.`,
      { code: "invalid-name-signature-threshold", value: String(threshold) },
    )
  }
  return { numerator: hundredths, denominator: 100 }
}

function tooManyCandidates(threshold: Ratio): DiffError {
  const value = String(quotient(threshold))
  return new DiffError(
    `nameSignatureThreshold ${value} leaves more than ${NAME_SIGNATURE_CANDIDATE_LIMIT.toLocaleString("en-US")} candidate pairs to rank; raise it, or set it to null for the automatic threshold.`,
    { code: "name-signature-candidates-exceeded", value },
  )
}

function rowFor(qname: string): Row {
  const tokens = tokenizeName(lastSegment(qname)).length
  if (tokens <= 1) return EXACT_MATCH_ONLY
  if (tokens === 2) return TWO_TOKEN_THRESHOLD
  return DEFAULT_THRESHOLD
}
