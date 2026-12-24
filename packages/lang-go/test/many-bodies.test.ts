import { nodeReads } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { langGoPlugin } from "../src/index"
import { go, walkOf } from "./fixtures/go"

const FEW = 10
const MANY = 400

const joined = (count: number, item: (i: number) => string, separator: string) =>
  Array.from({ length: count }, (_, i) => item(i)).join(separator)

describe("a function that nests one level per term", () => {
  it.each([
    ["a chain of calls", (count: number) => `return app${joined(count, (i) => `.Get(${i})`, "")}`],
    [
      "calls nested as arguments",
      (count: number) => `return ${"app.F(".repeat(count)}1${")".repeat(count)}`,
    ],
    ["a sum of calls", (count: number) => `return ${joined(count, (i) => `f(${i})`, " + ")}`],
    [
      "an else-if chain",
      (count: number) => joined(count, (i) => `if n := g(${i}); n > 0 { f(n) }`, " else "),
    ],
  ])("reads the nodes of %s in proportion to its length, and no parent", async (_, body) => {
    const readsOf = (count: number, counted?: (member: string) => boolean) =>
      nodeReads(
        langGoPlugin,
        () => walkOf(go(`func f(app App) int { ${body(count)} }`), "f"),
        counted,
      )

    // Between linear and quadratic growth on purpose, so the guard is neither tight nor blind.
    expect(await readsOf(MANY)).toBeLessThan((await readsOf(FEW)) * (MANY / FEW) * 2)
    // tree-sitter finds a parent by descending from the root, so each read costs the nesting's depth.
    expect(await readsOf(MANY, (member) => member === "parent")).toBe(0)
  })
})
