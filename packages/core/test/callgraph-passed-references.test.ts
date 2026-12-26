import { symbolId } from "@aburi/test-support"
import { ABSTRACT_DECLARATION_DERIVED_BY, ACCESSOR_DERIVED_BY } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { resolveCallGraph } from "../src/callgraph"
import { edgesOf, importsOf, params } from "./fixtures/callgraph"
import { makeSymbol, type SymbolOverrides } from "./fixtures/ir"

const CALLER = "ts:src/a.ts#caller"
const SAVE = "ts:src/a.ts#save"

const passed = (target: string, line = 5) => ({
  target,
  line,
  resolved: null,
  passed: true as const,
})

function resolvePassed(target: string, declared: SymbolOverrides, caller: SymbolOverrides = {}) {
  return resolveCallGraph({
    symbols: [
      makeSymbol(CALLER, { calls: [passed(target)], ...caller }),
      makeSymbol(SAVE, declared),
      makeSymbol("ts:src/far.ts#distant"),
    ],
    importsByFile: importsOf("src/a.ts", { source: "somewhere", symbols: ["outside"] }),
  })
}

describe("resolveCallGraph — a function passed by reference", () => {
  it.each([
    ["a function", { kind: "function" }],
    ["a method", { kind: "method" }],
    [
      "an abstract method",
      { kind: "method", derivedBy: ["class-method", ABSTRACT_DECLARATION_DERIVED_BY] },
    ],
  ] satisfies [string, SymbolOverrides][])(
    "keeps the name of %s as a call that says so",
    (_, declared) => {
      const result = resolvePassed("save", declared)

      expect(result.symbols[0]?.calls).toEqual([
        { target: "save", line: 5, resolved: SAVE, passed: true },
      ])
      expect(edgesOf(result)).toEqual([[CALLER, SAVE, "high"]])
      expect(result.stats).toMatchObject({ totalCalls: 1, resolvedCalls: 1 })
    },
  )

  it.each<[string, string, SymbolOverrides, SymbolOverrides?]>([
    ["a constant", "save", { kind: "const" }],
    ["a class", "save", { kind: "class" }],
    ["a getter", "save", { kind: "method", derivedBy: ["class-method", ACCESSOR_DERIVED_BY] }],
    ["a dropped function", "save", { dropped: true, dropReason: "trivial" }],
    ["a parameter of the caller", "save", {}, { signature: params("save") }],
    ["nothing in the workspace", "missing", {}],
    ["what a package outside the workspace exports", "outside", {}],
    ["a function only its spelling matches", "distant", {}],
  ])("leaves out the name of %s, with no diagnostic", (_, target, declared, caller = {}) => {
    const result = resolvePassed(target, declared, caller)

    expect(result.symbols[0]?.calls).toEqual([])
    expect(result.edges).toEqual([])
    expect(result.diagnostics).toEqual([])
    expect(result.stats).toEqual({
      totalCalls: 0,
      resolvedCalls: 0,
      unresolved: { localScope: 0, external: 0, dynamic: 0, ambiguous: 0, noMatch: 0 },
    })
  })

  it("keeps the calls around it in their order", () => {
    const { symbols } = resolveCallGraph({
      symbols: [
        makeSymbol(CALLER, {
          calls: [
            { target: "xs.map", line: 5, resolved: null },
            passed("missing"),
            passed("save"),
            { target: "save", line: 6, resolved: null },
          ],
        }),
        makeSymbol(SAVE),
      ],
      importsByFile: new Map(),
    })

    expect(symbols.find(({ id }) => id === symbolId(CALLER))?.calls).toEqual([
      { target: "xs.map", line: 5, resolved: null },
      { target: "save", line: 5, resolved: SAVE, passed: true },
      { target: "save", line: 6, resolved: SAVE },
    ])
  })
})
