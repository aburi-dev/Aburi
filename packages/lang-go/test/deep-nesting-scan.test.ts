import {
  GENERATED_DEPTH,
  GENERATED_SOURCE_CONFIG,
  GENERATED_SOURCE_TEST,
  generatedRun,
  symbolById,
  useScratchWorkspace,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { scanWithoutWarnings } from "./fixtures/go"

const workspace = useScratchWorkspace("go-deep-nesting")

/** A target spells every call before its own, so what a chain's calls hold grows with its square. */
const CHAINED_CALLS = 2_000

describe("a file that nests as deep as generated code does", GENERATED_SOURCE_TEST, () => {
  it.each([
    {
      what: "a constant of concatenated strings",
      source: `const deep = ${generatedRun(" + ", (i) => `"l${i}\\n"`)}`,
      rules: ["value"],
    },
    {
      what: "a returned sum of calls",
      source: `func deep() int { return ${generatedRun(" + ", (i) => `f(${i})`)} }`,
      calls: GENERATED_DEPTH,
      rules: ["return"],
    },
    {
      what: "a guard of joined conditions",
      source: `func deep(n int) int { if ${generatedRun(" && ", (i) => `n != ${i}`)} { return n }; return 0 }`,
      rules: ["guard"],
    },
    {
      what: "an else-if chain",
      source: `func deep(n int) { ${generatedRun(" else ", (i) => `if n == ${i} { f(${i}) }`)} }`,
      calls: GENERATED_DEPTH,
      rules: Array(GENERATED_DEPTH).fill("branch"),
    },
    {
      what: "a constraint's union",
      source: `type deep interface { ${generatedRun(" | ", (i) => `T${i}`)} }`,
    },
    {
      what: "nested blocks",
      source: `func deep() { ${"{".repeat(GENERATED_DEPTH)} f() ${"}".repeat(GENERATED_DEPTH)} }`,
      calls: 1,
    },
    {
      what: "a chain of calls",
      source: `func deep(b B) int { return b${generatedRun("", (i) => `.a(${i})`, CHAINED_CALLS)} }`,
      calls: CHAINED_CALLS,
    },
    {
      what: "a deferred chain of calls",
      source: `func deep(b B) { defer b${generatedRun("", (i) => `.a(${i})`, CHAINED_CALLS)} }`,
      calls: CHAINED_CALLS,
      rules: ["defer"],
    },
    {
      what: "an element of a field read through fields",
      source: `func deep() { type node struct { next *node; run map[Kind]func(int) }; var n node; n${".next".repeat(GENERATED_DEPTH)}.run[Kind](1) }`,
      calls: 1,
    },
    {
      what: "an instantiation by a pointer to pointers",
      source: `func deep() { f[${"*".repeat(GENERATED_DEPTH)}T]() }`,
      calls: 1,
    },
    {
      what: "a value `new` copies over and over",
      source: `func deep() { _ = ${"new(".repeat(GENERATED_DEPTH)}1${")".repeat(GENERATED_DEPTH)} }`,
      calls: GENERATED_DEPTH,
    },
  ])("reads $what", async ({ source, calls = 0, rules = [] }) => {
    await workspace.writeSource("a.go", `package a\n\n${source}\n\nfunc after() {}\n`)
    const ir = await scanWithoutWarnings(workspace.root, GENERATED_SOURCE_CONFIG)

    expect(ir.symbols.map((symbol) => symbol.name).sort()).toEqual(["after", "deep"])
    const deep = symbolById({ ir }, "go:a.go#deep")
    expect(deep.calls).toHaveLength(calls)
    expect(deep.rules.map((rule) => rule.type)).toEqual(rules)
  })
})
