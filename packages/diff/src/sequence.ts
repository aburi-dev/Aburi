export function appearInAnotherOrder(base: readonly string[], head: readonly string[]): boolean {
  const inBase = new Set(base)
  const inHead = new Set(head)
  const was = base.filter((item) => inHead.has(item))
  const now = head.filter((item) => inBase.has(item))
  const shared = was.length - beyondCounts(was, now).length
  // One order for both leaves no more than these unpaired, so no other pairing need be looked for.
  const unshared = Math.min(was.length, now.length) - shared
  return pairWithin(was, now, equalCost, unshared).length < shared
}

/** The occurrences in `side` that `other` holds no counterpart for, the earlier ones paired first. */
export function beyondCounts<T>(
  side: readonly T[],
  other: readonly T[],
  keyOf: (item: T) => string = String,
): T[] {
  const budget = new Map<string, number>()
  for (const item of other) {
    const key = keyOf(item)
    budget.set(key, (budget.get(key) ?? 0) + 1)
  }
  const extra: T[] = []
  for (const item of side) {
    const key = keyOf(item)
    const left = budget.get(key) ?? 0
    if (left > 0) budget.set(key, left - 1)
    else extra.push(item)
  }
  return extra
}

/** An element with its position in the whole array, so a pairing of a part needs no index remap. */
export interface Slot<T> {
  readonly index: number
  readonly element: T
}

export function slotsOf<T>(elements: readonly T[]): Slot<T>[] {
  return elements.map((element, index) => ({ index, element }))
}

/** What pairing an element of one side with one of the other costs, or null where they may not pair. */
type CostOf<T> = (inA: T, inB: T) => number | null

const equalCost: CostOf<string> = (a, b) => (a === b ? 0 : null)

/** The positions, in `a` and in `b`, of the longest run of elements both hold in one order. */
export function longestCommonSubsequence(
  a: readonly string[],
  b: readonly string[],
): [inA: number, inB: number][] {
  return pairInOrder(slotsOf(a), slotsOf(b), (x, y) => equalCost(x.element, y.element)).map(
    ([x, y]) => [x.index, y.index],
  )
}

/**
 * The most elements of `a` and `b` that pair without two pairs crossing and, of the ways to pair
 * that many, one that costs the least in all. Among equals the earliest pair wins.
 */
export function pairInOrder<T>(a: readonly T[], b: readonly T[], costOf: CostOf<T>): [T, T][] {
  const shorter = Math.min(a.length, b.length)
  for (let slack = 1; ; slack *= 4) {
    const pairs = pairWithin(a, b, costOf, slack)
    // A way outside the band leaves more unpaired than this one does.
    if (shorter - pairs.length <= slack) return pairs
  }
}

const UNREACHED = -1
const PAIR = 0
const SKIP_IN_A = 1
const SKIP_IN_B = 2

/**
 * `pairInOrder` over the ways that leave at most `slack` of the shorter side unpaired. They keep to a
 * band around the diagonal, so the table grows with how far the two sides differ rather than with
 * the product of their lengths.
 */
function pairWithin<T>(
  a: readonly T[],
  b: readonly T[],
  costOf: CostOf<T>,
  slack: number,
): [T, T][] {
  // A band of one diagonal has no way past two elements that may not pair.
  const margin = Math.max(slack, 1)
  const lowest = Math.min(0, b.length - a.length) - margin
  const highest = Math.max(0, b.length - a.length) + margin
  const width = Math.min(highest - lowest, b.length) + 1
  const firstOf = (inA: number): number => Math.max(0, inA + lowest)
  const steps = new Uint8Array(a.length * width)
  // The best from each position of `b` on, first for the row after `inA`, then for its own.
  const counts = new Int32Array(b.length + 2).fill(UNREACHED)
  counts.fill(0, firstOf(a.length), b.length + 1)
  const costs = new Float64Array(b.length + 2)

  for (let inA = a.length - 1; inA >= 0; inA--) {
    const inThisRow = a[inA]
    const first = firstOf(inA)
    const last = Math.min(b.length, inA + highest)
    let countAfterBoth = counts[last + 1] ?? UNREACHED
    let costAfterBoth = costs[last + 1] ?? 0
    counts[last + 1] = UNREACHED
    for (let inB = last; inB >= first; inB--) {
      const countAfterA = counts[inB] ?? UNREACHED
      const costAfterA = costs[inB] ?? 0
      const countAfterB = counts[inB + 1] ?? UNREACHED
      const costAfterB = costs[inB + 1] ?? 0
      let step = SKIP_IN_A
      let count = countAfterA
      let cost = costAfterA
      if (countAfterB > count || (countAfterB === count && costAfterB < cost)) {
        step = SKIP_IN_B
        count = countAfterB
        cost = costAfterB
      }
      const inThisColumn = b[inB]
      const own =
        countAfterBoth === UNREACHED || inThisRow === undefined || inThisColumn === undefined
          ? null
          : costOf(inThisRow, inThisColumn)
      if (own !== null) {
        const pairedCount = countAfterBoth + 1
        const pairedCost = costAfterBoth + own
        if (pairedCount > count || (pairedCount === count && pairedCost <= cost)) {
          step = PAIR
          count = pairedCount
          cost = pairedCost
        }
      }
      steps[inA * width + inB - first] = step
      counts[inB] = count
      costs[inB] = cost
      countAfterBoth = countAfterA
      costAfterBoth = costAfterA
    }
  }

  const pairs: [T, T][] = []
  let inA = 0
  let inB = 0
  for (;;) {
    const [x, y] = [a[inA], b[inB]]
    if (x === undefined || y === undefined) return pairs
    const step = steps[inA * width + inB - firstOf(inA)]
    if (step === PAIR) pairs.push([x, y])
    if (step !== SKIP_IN_B) inA++
    if (step !== SKIP_IN_A) inB++
  }
}
