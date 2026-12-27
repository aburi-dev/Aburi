import { nodeReads } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { langTypescriptPlugin } from "../src/index"
import { walksOf } from "./fixtures/ctx"

const readsOf = (source: string, counted?: (member: string) => boolean) =>
  nodeReads(langTypescriptPlugin, () => walksOf(source), counted)

const lines = (count: number, line: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => line(i)).join("\n")

const routes = (count: number) =>
  `new Hono()\n${lines(count, (i) => `  .get("/p${i}", (c) => c.json(${i}))`)}`

// tree-sitter finds a parent by descending from the root, so each read costs the nesting's depth.
const parentsOf = (source: string) => readsOf(source, (member) => member === "parent")

const FEW = 10
const MANY = 400
// Between linear and quadratic growth on purpose, so the guard is neither tight nor blind.
const LIMIT = (MANY / FEW) * 2

describe("a Symbol of many bodies", () => {
  it.each([
    ["a module of many statements", (count: number) => lines(count, (i) => `if (f${i}) run${i}()`)],
    [
      "a const whose call is handed many functions",
      (count: number) =>
        `export const app = compose(${lines(count, (i) => `(c) => c.step${i}(),`)})`,
    ],
    [
      "a const holding a chain that registers many functions",
      (count: number) => `export const app = ${routes(count)}`,
    ],
    [
      "a function that hands many calls one large construction",
      (count: number) =>
        `const made = new Big({${lines(count, (i) => `k${i}: { a: ${i} },`)}})\nexport function f() {\n${lines(count, () => "use(made)")}\n}`,
    ],
  ])("reads the nodes and the parents of %s in proportion to its length", async (_, shape) => {
    const parents = (count: number) => parentsOf(shape(count))
    expect(await readsOf(shape(MANY))).toBeLessThan((await readsOf(shape(FEW))) * LIMIT)
    expect(await parents(MANY)).toBeLessThan((await parents(FEW)) * LIMIT)
  })
})

describe("a function whose conditions all read one value", () => {
  it.each([
    ["an object of many keys", (count: number) => `{ ${lines(count, (i) => `k${i}: ${i},`)} }`],
    ["a call handed many names", (count: number) => `of(${lines(count, (i) => `n${i},`)})`],
  ])("reads the nodes of %s in proportion to its length", async (_, value) => {
    const written = (count: number) =>
      `function f(x) { const T = ${value(count)}\n${lines(count, (i) => `if (T[x] > ${i}) go()`)} }`
    expect(await readsOf(written(MANY))).toBeLessThan((await readsOf(written(FEW))) * LIMIT)
  })

  it("reads the nodes of a pattern of many names in proportion to its length", async () => {
    const written = (count: number) =>
      `function f(x) { const { ${lines(count, (i) => `n${i},`)} } = x\n${lines(count, (i) => `if (n${i}) go()`)} }`
    expect(await readsOf(written(MANY))).toBeLessThan((await readsOf(written(FEW))) * LIMIT)
  })
})

describe("a function that nests one level per term", () => {
  it.each([
    ["a chain of calls", (count: number) => `return ${routes(count)}`],
    [
      "calls nested as arguments",
      (count: number) => `return ${"x.f(".repeat(count)}1${")".repeat(count)}`,
    ],
    [
      "asserted chains nested as arguments",
      (count: number) => `return ${"<T>new A(".repeat(count)}1${").m()".repeat(count)}`,
    ],
    ["an asserted chain of calls", (count: number) => `return <T>new A()${".m()".repeat(count)}`],
    [
      "an else-if chain",
      (count: number) =>
        Array.from({ length: count }, (_, i) => `if (n === ${i}) { x.f(${i}) }`).join(" else "),
    ],
  ])(
    "reads the nodes of %s in proportion to its length, and its parents as often as a short one's",
    async (_, body) => {
      const written = (count: number) => `export function f(n) { ${body(count)} }`
      expect(await readsOf(written(MANY))).toBeLessThan((await readsOf(written(FEW))) * LIMIT)
      expect(await parentsOf(written(MANY))).toBe(await parentsOf(written(FEW)))
    },
  )
})
