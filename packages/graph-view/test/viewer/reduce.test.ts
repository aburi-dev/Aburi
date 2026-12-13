import { describe, expect, it } from "vitest"
import { impliedEdges } from "../../src/viewer/reduce"

type Edge = { readonly from: number; readonly to: number }

const edge = (from: number, to: number): Edge => ({ from, to })

/** Every pair `[a, b]` such that a path of `edges` leads from `a` to `b`. */
function reachable(count: number, edges: readonly Edge[]): string[] {
  const pairs: string[] = []
  for (let start = 0; start < count; start++) {
    const seen = new Set<number>()
    const queue = edges.filter(({ from }) => from === start).map(({ to }) => to)
    while (queue.length > 0) {
      const node = queue.shift() ?? start
      if (seen.has(node)) continue
      seen.add(node)
      for (const { from, to } of edges) if (from === node) queue.push(to)
    }
    for (const node of [...seen].sort((a, b) => a - b)) pairs.push(`${start}>${node}`)
  }
  return pairs
}

const drawn = (count: number, edges: readonly Edge[]): Edge[] => {
  const implied = impliedEdges(count, edges)
  return edges.filter((_, index) => !implied.has(index))
}

/** Graphs of up to eight nodes, one edge for each ordered pair, from a fixed seed. */
function* seededGraphs(): Generator<[count: number, edges: Edge[]]> {
  let state = 0x2545f491
  const next = () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return state / 2 ** 32
  }
  for (let graph = 0; graph < 300; graph++) {
    const count = 2 + Math.floor(next() * 7)
    const density = 0.15 + next() * 0.5
    const edges: Edge[] = []
    for (let from = 0; from < count; from++) {
      for (let to = 0; to < count; to++)
        if (from !== to && next() < density) edges.push(edge(from, to))
    }
    yield [count, edges]
  }
}

describe("impliedEdges", () => {
  it.each([
    ["an edge a longer path also takes", 3, [edge(0, 1), edge(1, 2), edge(0, 2)], [2]],
    [
      "an edge a path of several steps also takes",
      4,
      [edge(0, 1), edge(1, 2), edge(2, 3), edge(0, 3)],
      [3],
    ],
    ["no edge of a chain", 3, [edge(0, 1), edge(1, 2)], []],
    ["no edge of two paths to one node", 4, [edge(0, 1), edge(0, 2), edge(1, 3), edge(2, 3)], []],
    ["no edge whose only other path runs back through its source", 2, [edge(0, 1), edge(1, 0)], []],
    [
      "no edge whose target the other path reaches only by going round a cycle from the target",
      3,
      [edge(0, 1), edge(1, 2), edge(2, 1)],
      [],
    ],
    [
      "one of two edges into a cycle, each of which the other's path implies",
      3,
      [edge(0, 1), edge(0, 2), edge(1, 2), edge(2, 1)],
      [0],
    ],
    ["no edge from a node to itself", 1, [edge(0, 0)], []],
  ])("finds %s", (_, count, edges, expected) => {
    expect([...impliedEdges(count, edges)]).toEqual(expected)
  })

  it("leaves every node reaching what it reached, in every graph of a seeded set", () => {
    for (const [count, edges] of seededGraphs()) {
      expect(reachable(count, drawn(count, edges))).toEqual(reachable(count, edges))
    }
  })

  it("draws no edge that the other drawn edges imply, in every graph of a seeded set", () => {
    for (const [count, edges] of seededGraphs()) {
      const kept = drawn(count, edges)
      expect(impliedEdges(count, kept)).toEqual(new Set())
    }
  })
})
