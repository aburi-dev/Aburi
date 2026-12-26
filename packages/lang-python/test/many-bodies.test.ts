import { nodeReads } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { canonicalText } from "../src/canonical-text"
import { langPythonPlugin } from "../src/index"
import { parseSource, py, walkOf } from "./fixtures/python"

const FEW = 10
const MANY = 400

const joined = (count: number, item: (i: number) => string, separator: string) =>
  Array.from({ length: count }, (_, i) => item(i)).join(separator)

describe("a function that binds one name again and again", () => {
  it.each([
    ["what a call gives back", (i: number) => `x = app.get(${i})`],
    ["what a class constructs", () => "x = Row()"],
  ])("reads the nodes of calls on %s in proportion to its length", async (_, binding) => {
    const readsOf = (count: number) => {
      const body = joined(count, (i) => `    ${binding(i)}\n    x.json()`, "\n")
      return nodeReads(langPythonPlugin, () => walkOf(py("def f(app):", body), "f"))
    }

    expect(await readsOf(MANY)).toBeLessThan((await readsOf(FEW)) * (MANY / FEW) * 2)
  })
})

describe("a function that nests one level per term", () => {
  it.each([
    ["a chain of calls", (count: number) => `return app${joined(count, (i) => `.get(${i})`, "")}`],
    [
      "calls nested as arguments",
      (count: number) => `return ${"app.f(".repeat(count)}1${")".repeat(count)}`,
    ],
    ["a sum of calls", (count: number) => `return ${joined(count, (i) => `f(${i})`, " + ")}`],
    [
      "an elif chain",
      (count: number) => joined(count, (i) => `if app == ${i}:\n        f(${i})`, "\n    el"),
    ],
  ])("reads the nodes of %s in proportion to its length, and no parent", async (_, body) => {
    const readsOf = (count: number, counted?: (member: string) => boolean) =>
      nodeReads(
        langPythonPlugin,
        () => walkOf(py("def f(app):", `    ${body(count)}`), "f"),
        counted,
      )

    // Between linear and quadratic growth on purpose, so the guard is neither tight nor blind.
    expect(await readsOf(MANY)).toBeLessThan((await readsOf(FEW)) * (MANY / FEW) * 2)
    // tree-sitter finds a parent by descending from the root, so each read costs the nesting's depth.
    expect(await readsOf(MANY, (member) => member === "parent")).toBe(0)
  })
})

describe("canonical text", () => {
  it("stops reading a list once its budget is full", async () => {
    const reads = async (count: number) => {
      const { tree } = await parseSource(`x = [${joined(count, (i) => `${i}`, ", ")}]`)
      const list = tree?.rootNode.descendantsOfType("list")[0]
      if (list === undefined) throw new Error("the parse found no list")
      return nodeReads(langPythonPlugin, async () =>
        canonicalText(list, list.startIndex, list.endIndex, 64),
      )
    }

    expect(await reads(MANY * 5)).toBe(await reads(MANY))
  })
})
