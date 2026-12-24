import { describe, expect, it } from "vitest"
import { pairsOfNearNames } from "../src/match/near-names"
import { createNameScorer } from "../src/similarity"
import { bare } from "./helpers"

const MOVED = 2_000

describe("pairsOfNearNames", () => {
  it.each<
    [string, (i: number) => string, (i: number) => string, { paired: number; atMost: number }]
  >([
    [
      "of one name each",
      (i) => `OrderService${i}.run`,
      (i) => `OrderService${i}.run`,
      { paired: MOVED, atMost: 0 },
    ],
    [
      "all of one name",
      () => "getServerSideProps",
      () => "getServerSideProps",
      { paired: MOVED, atMost: 0 },
    ],
    [
      "gaining a word near enough to keep the pair",
      (i) => `loadUserAccountBillingInvoiceTotal${i}`,
      (i) => `loadUserAccountBillingInvoiceTotal${i}Now`,
      { paired: MOVED, atMost: MOVED },
    ],
    [
      "renamed by one word of three",
      (i) => `OrderService${i}.run`,
      (i) => `OrderQueue${i}.run`,
      { paired: 0, atMost: MOVED },
    ],
  ])("scores no base against every head among functions %s", (_, was, now, { paired, atMost }) => {
    const functions = (directory: string, nameOf: (i: number) => string) =>
      Array.from({ length: MOVED }, (_, i) => bare(`${directory}/f${i}.ts`, nameOf(i), "function"))
    const scorer = createNameScorer()
    let scored = 0
    const pairs = pairsOfNearNames(functions("old", was), functions("new", now), {
      ...scorer,
      name: (base, head) => {
        scored++
        return scorer.name(base, head)
      },
    })
    expect(pairs).toHaveLength(paired)
    expect(scored).toBeLessThanOrEqual(atMost)
  })
})
