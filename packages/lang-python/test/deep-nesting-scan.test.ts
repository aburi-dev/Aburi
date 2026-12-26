import {
  GENERATED_DEPTH,
  GENERATED_SOURCE_CONFIG,
  GENERATED_SOURCE_TEST,
  generatedRun,
  symbolById,
  useScratchWorkspace,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { scanWithoutWarnings } from "./fixtures/python"

const workspace = useScratchWorkspace("python-deep-nesting")

/** A target spells every call before its own, so what a chain's calls hold grows with its square. */
const CHAINED_CALLS = 2_000

describe("a file that nests as deep as generated code does", GENERATED_SOURCE_TEST, () => {
  it.each([
    {
      what: "a constant of concatenated strings",
      source: `deep = (${generatedRun(" + ", (i) => `"l${i}\\n"`)})`,
      rules: ["value"],
    },
    {
      what: "a union written with `|`",
      source: `type deep = ${generatedRun(" | ", (i) => `T${i}`)}`,
    },
    {
      what: "a parameter's union",
      source: `def deep(a: ${generatedRun(" | ", (i) => `T${i}`)}): pass`,
    },
    {
      what: "a returned sum of calls",
      source: `def deep():\n    return ${generatedRun(" + ", (i) => `f(${i})`)}`,
      calls: GENERATED_DEPTH,
      rules: ["return"],
    },
    {
      what: "a guard of joined conditions",
      source: `def deep(n):\n    if ${generatedRun(" and ", (i) => `n != ${i}`)}:\n        raise n`,
      rules: ["guard", "throw"],
    },
    {
      what: "an elif chain",
      source: `def deep(n):\n    ${generatedRun("\n    el", (i) => `if n == ${i}:\n        f(${i})`)}`,
      calls: GENERATED_DEPTH,
      rules: Array(GENERATED_DEPTH).fill("branch"),
    },
    {
      what: "a chain of calls",
      source: `def deep(b):\n    return b${generatedRun("", (i) => `.a(${i})`, CHAINED_CALLS)}`,
      calls: CHAINED_CALLS,
    },
    {
      what: "a collection built from collections",
      source: `deep = ${"frozenset(".repeat(GENERATED_DEPTH)}[1]${")".repeat(GENERATED_DEPTH)}`,
      calls: GENERATED_DEPTH,
      rules: ["value"],
    },
    {
      what: "a target of nested tuples",
      source: `def deep(n):\n    ${"(".repeat(GENERATED_DEPTH)}a${",)".repeat(GENERATED_DEPTH)} = n`,
    },
  ])("reads $what", async ({ source, calls = 0, rules = [] }) => {
    await workspace.writeSource("a.py", `${source}\n\n\ndef after():\n    pass\n`)
    const ir = await scanWithoutWarnings(workspace.root, GENERATED_SOURCE_CONFIG)

    expect(ir.symbols.map((symbol) => symbol.name).sort()).toEqual(["after", "deep"])
    const deep = symbolById({ ir }, "py:a.py#deep")
    expect(deep.calls).toHaveLength(calls)
    expect(deep.rules.map((rule) => rule.type)).toEqual(rules)
  })
})
