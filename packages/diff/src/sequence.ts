export function appearInAnotherOrder(base: readonly string[], head: readonly string[]): boolean {
  const shared = base.length - beyondCounts(base, head).length
  return longestCommonSubsequence(base, head).length < shared
}

/** The occurrences in `side` that `other` holds no counterpart for, the earlier ones paired first. */
export function beyondCounts<T>(
  side: readonly T[],
  other: readonly T[],
  keyOf: (item: T) => string = String,
): T[] {
  const budget = new Map<string, number>()
  for (const item of other) budget.set(keyOf(item), (budget.get(keyOf(item)) ?? 0) + 1)
  const extra: T[] = []
  for (const item of side) {
    const key = keyOf(item)
    const left = budget.get(key) ?? 0
    if (left > 0) budget.set(key, left - 1)
    else extra.push(item)
  }
  return extra
}

/** The positions, in `a` and in `b`, of the longest run of elements both hold in one order. */
export function longestCommonSubsequence(
  a: readonly string[],
  b: readonly string[],
): (readonly [inA: number, inB: number])[] {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end++
  }
  return [
    ...Array.from({ length: start }, (_, i) => [i, i] as const),
    ...commonBetween(a, b, start, end),
    ...Array.from({ length: end }, (_, i) => [a.length - end + i, b.length - end + i] as const),
  ]
}

function commonBetween(
  a: readonly string[],
  b: readonly string[],
  start: number,
  end: number,
): (readonly [number, number])[] {
  const rows = a.length - end - start
  const columns = b.length - end - start
  const width = columns + 1
  // The length of the longest run from each pair of positions on.
  const longest = new Uint32Array((rows + 1) * width)
  const from = (i: number, j: number): number => longest[i * width + j] ?? 0
  const meet = (i: number, j: number): boolean => a[start + i] === b[start + j]
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = columns - 1; j >= 0; j--) {
      longest[i * width + j] = meet(i, j)
        ? from(i + 1, j + 1) + 1
        : Math.max(from(i + 1, j), from(i, j + 1))
    }
  }
  const common: (readonly [number, number])[] = []
  let i = 0
  let j = 0
  while (i < rows && j < columns) {
    if (meet(i, j)) {
      common.push([start + i, start + j])
      i++
      j++
    } else if (from(i + 1, j) >= from(i, j + 1)) i++
    else j++
  }
  return common
}
