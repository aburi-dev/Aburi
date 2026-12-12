import { describe, expect, it } from "vitest"
import { impliedEdges } from "../../src/viewer/reduce"

const edge = (from: number, to: number) => ({ from, to })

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
    ["no edge from a node to itself", 1, [edge(0, 0)], []],
  ])("finds %s", (_, count, edges, expected) => {
    expect([...impliedEdges(count, edges)]).toEqual(expected)
  })
})
