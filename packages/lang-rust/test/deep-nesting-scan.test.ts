import {
  GENERATED_DEPTH,
  GENERATED_SOURCE_CONFIG,
  GENERATED_SOURCE_TEST,
  generatedRun,
  symbolById,
  useScratchWorkspace,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { scanWithoutWarnings } from "./fixtures/rust"

const workspace = useScratchWorkspace("rust-deep-nesting")

/** A target spells every call before its own, so what a chain's calls hold grows with its square. */
const CHAINED_CALLS = 2_000

describe("a file that nests as deep as generated code does", GENERATED_SOURCE_TEST, () => {
  it.each([
    {
      what: "a constant of added terms",
      source: `pub const deep: u32 = ${generatedRun(" + ", (i) => `${i}`)};`,
      rules: ["value"],
    },
    {
      what: "a returned sum of calls",
      source: `pub fn deep() -> u32 { ${generatedRun(" + ", (i) => `f(${i})`)} }`,
      calls: GENERATED_DEPTH,
      rules: ["return"],
    },
    {
      what: "a guard of joined conditions",
      source: `pub fn deep(n: u32) -> u32 { if ${generatedRun(" && ", (i) => `n != ${i}`)} { return n; } 0 }`,
      rules: ["guard"],
    },
    {
      what: "an else-if chain",
      source: `pub fn deep(n: u32) { ${generatedRun(" else ", (i) => `if n == ${i} { f(${i}); }`)} }`,
      calls: GENERATED_DEPTH,
      rules: Array(GENERATED_DEPTH).fill("branch"),
    },
    {
      what: "an or-pattern",
      source: `pub fn deep(n: u32) { match n { ${generatedRun(" | ", (i) => `${i}`)} => f(), _ => {} } }`,
      calls: 1,
      rules: ["match", "case", "case"],
    },
    {
      what: "nested blocks",
      source: `pub fn deep() { ${"{".repeat(GENERATED_DEPTH)} f(); ${"}".repeat(GENERATED_DEPTH)} }`,
      calls: 1,
    },
    {
      what: "a chain of calls",
      source: `pub fn deep(b: B) -> u32 { b${generatedRun("", (i) => `.a(${i})`, CHAINED_CALLS)} }`,
      calls: CHAINED_CALLS,
    },
    {
      what: "a chain of propagated calls",
      source: `pub fn deep(b: B) -> R { b${generatedRun("", (i) => `.a(${i})?`, CHAINED_CALLS)} }`,
      calls: CHAINED_CALLS,
      rules: Array(CHAINED_CALLS).fill("propagate"),
    },
    {
      what: "a chain of calls from a path, handed what paths give",
      source: `pub fn deep() -> u32 { crate::b()${generatedRun("", (i) => `.a(crate::c(${i}))`, CHAINED_CALLS)} }`,
      calls: 2 * CHAINED_CALLS + 1,
    },
  ])("reads $what", async ({ source, calls = 0, rules = [] }) => {
    await workspace.writeSource("src/lib.rs", `${source}\npub fn after() {}\n`)
    const ir = await scanWithoutWarnings(workspace.root, GENERATED_SOURCE_CONFIG)

    expect(ir.symbols.map((symbol) => symbol.name).sort()).toEqual(["after", "deep"])
    const deep = symbolById({ ir }, "rs:src/lib.rs#deep")
    expect(deep.calls).toHaveLength(calls)
    expect(deep.rules.map((rule) => rule.type)).toEqual(rules)
  })
})
