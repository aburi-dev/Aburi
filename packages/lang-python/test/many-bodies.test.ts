import { describe, expect, it } from "vitest"
import { canonicalText } from "../src/canonical-text"
import { readingNodes } from "./fixtures/node-reads"
import { parseSource, py, walkOf } from "./fixtures/python"

async function nodeReads<T>(
  run: () => Promise<T>,
  counted = (_member: string) => true,
): Promise<number> {
  let reads = 0
  await readingNodes((_node, member) => {
    if (counted(member)) reads += 1
  }, run)
  return reads
}

const FEW = 10
const MANY = 400

const joined = (count: number, item: (i: number) => string, separator: string) =>
  Array.from({ length: count }, (_, i) => item(i)).join(separator)

describe("a function of one long expression", () => {
  it.each([
    ["a chain of calls", (count: number) => `app${joined(count, (i) => `.get(${i})`, "")}`],
    ["a sum of calls", (count: number) => joined(count, (i) => `f(${i})`, " + ")],
  ])("reads the parents of %s in proportion to its length", async (_, expression) => {
    const parents = (count: number) =>
      nodeReads(
        () => walkOf(py("def f(app):", `    return ${expression(count)}`), "f"),
        (member) => member === "parent",
      )
    // Only `parent` is counted: tree-sitter finds a parent by descending from the root, so each read
    // costs the expression's depth. Between linear and quadratic growth on purpose, so the guard is
    // neither tight nor blind.
    expect(await parents(MANY)).toBeLessThanOrEqual((await parents(FEW)) * (MANY / FEW) * 2)
  })
})

describe("canonical text", () => {
  it("stops reading a list once its budget is full", async () => {
    const reads = async (count: number) => {
      const { tree } = await parseSource(`x = [${joined(count, (i) => `${i}`, ", ")}]`)
      const list = tree?.rootNode.descendantsOfType("list")[0]
      if (list === undefined) throw new Error("the parse found no list")
      return nodeReads(async () => canonicalText(list, list.startIndex, list.endIndex, 64))
    }

    expect(await reads(MANY * 5)).toBe(await reads(MANY))
  })
})
