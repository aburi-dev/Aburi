import { GENERATED_DEPTH, generatedRun, symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { scanWithoutWarnings } from "./fixtures/scan"

const workspace = useScratchWorkspace("typescript-deep-nesting")

describe("a file that nests as deep as generated code does", () => {
  it.each([
    {
      what: "a union of string literals",
      source: `export type deep = ${generatedRun(" | ", (i) => `"i${i}"`)}`,
    },
    {
      what: "an intersection of object types",
      source: `export type deep = ${generatedRun(" & ", (i) => `{ a${i}: 1 }`)}`,
    },
    {
      what: "a parameter's union",
      source: `export function deep(a: ${generatedRun(" | ", (i) => `"i${i}"`)}) {}`,
    },
    {
      what: "a parameter's union of intersections",
      source: `export function deep(a: ${generatedRun(" | ", (i) => `A${i} & B`)}) {}`,
    },
    {
      what: "a parameter's conditional type",
      source: `export function deep<T>(a: ${generatedRun(" : ", (i) => `T extends A${i} ? (B | C) & D`)} : never) {}`,
    },
    {
      what: "a constant of concatenated strings",
      source: `export const deep = ${generatedRun(" + ", (i) => `"l${i}\\n"`)}`,
      rules: ["value"],
    },
    {
      what: "a returned sum of calls",
      source: `export function deep() { return ${generatedRun(" + ", (i) => `f(${i})`)} }`,
      calls: GENERATED_DEPTH,
      rules: ["return"],
    },
    {
      what: "a guard of joined conditions",
      source: `export function deep(n) { if (${generatedRun(" && ", (i) => `n !== ${i}`)}) throw n }`,
      rules: ["guard", "throw"],
    },
    {
      what: "an else-if chain",
      source: `export function deep(n) { ${generatedRun(" else ", (i) => `if (n === ${i}) { f(${i}) }`)} }`,
      calls: GENERATED_DEPTH,
      rules: Array(GENERATED_DEPTH).fill("branch"),
    },
    {
      what: "nested blocks",
      source: `export function deep() { ${"{".repeat(GENERATED_DEPTH)} f() ${"}".repeat(GENERATED_DEPTH)} }`,
      calls: 1,
    },
    {
      what: "nested elements",
      source: `export const deep = () => ${"<a>".repeat(GENERATED_DEPTH)}${"</a>".repeat(GENERATED_DEPTH)}`,
      rules: ["return"],
    },
  ])("reads $what", async ({ source, calls = 0, rules = [] }) => {
    await workspace.writeSource("src/a.tsx", `${source}\nexport function after() {}\n`)
    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.symbols.map((symbol) => symbol.name).sort()).toEqual(["after", "deep"])
    const deep = symbolById({ ir }, "ts:src/a.tsx#deep")
    expect(deep.calls).toHaveLength(calls)
    expect(deep.rules.map((rule) => rule.type)).toEqual(rules)
  })
})
