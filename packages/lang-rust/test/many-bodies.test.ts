import { nodeReads } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { langRustPlugin } from "../src/index"
import { rust, walkOf } from "./fixtures/rust"

const FEW = 10
const MANY = 400

const joined = (count: number, item: (i: number) => string, separator: string) =>
  Array.from({ length: count }, (_, i) => item(i)).join(separator)

describe("a function whose conditions all read one value", () => {
  it("reads the nodes of a long value in proportion to its length", async () => {
    const readsOf = (count: number) => {
      const table = `let t = [${joined(count, (i) => `${i}`, ", ")}];`
      const checks = joined(count, (i) => `if t[x] > ${i} { go(); }`, "\n")
      return nodeReads(langRustPlugin, () =>
        walkOf(rust(`fn f(x: usize) { ${table} ${checks} }`), "f"),
      )
    }

    expect(await readsOf(MANY)).toBeLessThan((await readsOf(FEW)) * (MANY / FEW) * 2)
  })
})

describe("a function that nests one level per term", () => {
  it.each([
    ["a chain of calls", (count: number) => `app${joined(count, (i) => `.get(${i})`, "")}`],
    [
      "calls nested as arguments",
      (count: number) => `${"app.f(".repeat(count)}1${")".repeat(count)}`,
    ],
    ["a sum of calls", (count: number) => joined(count, (i) => `f(${i})`, " + ")],
    [
      "an else-if chain",
      (count: number) => joined(count, (i) => `if let Some(n) = g(${i}) { f(n); }`, " else "),
    ],
  ])(
    "reads the nodes of %s in proportion to its length, and its parents as often as a short one's",
    async (_, body) => {
      const readsOf = (count: number, counted?: (member: string) => boolean) =>
        nodeReads(
          langRustPlugin,
          () => walkOf(rust(`fn f(app: App) { ${body(count)} }`), "f"),
          counted,
        )

      // Between linear and quadratic growth on purpose, so the guard is neither tight nor blind.
      expect(await readsOf(MANY)).toBeLessThan((await readsOf(FEW)) * (MANY / FEW) * 2)
      // tree-sitter finds a parent by descending from the root, so each read costs the nesting's depth.
      const parents = (count: number) => readsOf(count, (member) => member === "parent")
      expect(await parents(MANY)).toBe(await parents(FEW))
    },
  )
})
