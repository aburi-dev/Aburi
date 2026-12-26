import { describe, expect, it } from "vitest"
import { appearInAnotherOrder, longestCommonSubsequence, pairInOrder } from "../src/sequence"

type Entry = readonly [text: string, line: number]

const costOf = ([a, lineOfA]: Entry, [b, lineOfB]: Entry): number | null =>
  a === b ? Math.abs(lineOfA - lineOfB) : null

/** The count and the cost of the best pairing, found by trying every one. */
function bestOf(a: readonly Entry[], b: readonly Entry[]): readonly [pairs: number, cost: number] {
  const [x, ...restOfA] = a
  const [y, ...restOfB] = b
  if (x === undefined || y === undefined) return [0, 0]
  const own = costOf(x, y)
  const [pairs, cost] = bestOf(restOfA, restOfB)
  const ways = [bestOf(restOfA, b), bestOf(a, restOfB)]
  if (own !== null) ways.push([pairs + 1, cost + own])
  return ways.reduce((best, way) =>
    way[0] > best[0] || (way[0] === best[0] && way[1] < best[1]) ? way : best,
  )
}

/** Entries `lines` gives the line of, written as each line's text. */
const entries = (texts: string, lines: readonly number[]): Entry[] =>
  [...texts].map((text, index) => [text, lines[index] ?? index])

describe("pairing in order", () => {
  it.each<[string, Entry[], Entry[]]>([
    ["nothing on one side", [], entries("ab", [])],
    ["nothing in common", entries("abc", []), entries("xyz", [])],
    ["the same on both sides", entries("aabb", []), entries("aabb", [])],
    ["one gone from the middle", entries("aaaaaa", [0, 1, 5, 6, 7, 9]), entries("aaaaa", [])],
    ["the nearer of two alike", entries("aa", [1, 9]), entries("a", [8])],
    ["two that changed places", entries("abab", []), entries("baba", [])],
    ["far more on one side", entries("ab", [3, 4]), entries("aabbaabb", [])],
    ["the last alone in common", entries("abcdef", []), entries("fuvwxyz", [])],
    ["every one after a long lead", entries("xxxxxabc", []), entries("abcyyyyy", [])],
  ])("pairs as many as can be, as cheaply as can be: %s", (_, a, b) => {
    const pairs = pairInOrder(a, b, costOf)
    const cost = pairs.reduce((sum, [x, y]) => sum + (costOf(x, y) ?? Number.NaN), 0)

    expect([pairs.length, cost]).toEqual(bestOf(a, b))
  })

  it("reads a number of pairs that follows the length, not its square, when one entry went", () => {
    const readsFor = (length: number): number => {
      const base = Array.from({ length }, (_, line): Entry => ["write", line])
      let reads = 0
      pairInOrder(base, base.slice(1), (a, b) => {
        reads++
        return costOf(a, b)
      })
      return reads
    }

    expect(readsFor(2000) / readsFor(1000)).toBeLessThan(2.1)
  })
})

describe("the longest run in one order", () => {
  it("answers the positions in both", () => {
    expect(longestCommonSubsequence(["a", "b", "c", "d"], ["b", "x", "d", "a"])).toEqual([
      [1, 0],
      [3, 2],
    ])
  })
})

describe("appearing in another order", () => {
  it.each([
    ["the same elements swapped", ["a", "b"], ["b", "a"], true],
    ["one moved past many", ["a", "b", "c", "d"], ["b", "c", "d", "a"], true],
    ["repeats among which one moved", ["a", "a", "b"], ["a", "b", "a"], true],
    ["one gone", ["a", "b", "c"], ["a", "c"], false],
    ["one gone and another come", ["a", "b"], ["x", "b"], false],
    ["fewer repeats of one", ["a", "b", "a", "a"], ["a", "b", "a"], false],
    ["nothing in common", ["a"], ["b"], false],
    ["nothing on one side", [], ["a"], false],
  ])("is told of %s: %j to %j", (_, base, head, expected) => {
    expect(appearInAnotherOrder(base, head)).toBe(expected)
    expect(appearInAnotherOrder(head, base)).toBe(expected)
  })
})
