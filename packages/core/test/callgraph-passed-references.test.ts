import { symbolId } from "@aburi/test-support"
import {
  ABSTRACT_DECLARATION_DERIVED_BY,
  ACCESSOR_DERIVED_BY,
  CALL_ARGUMENT_FUNCTION_DERIVED_BY,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { makeCallSiteKey, makeSymbolCallKey } from "../src/call-site"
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
      makeSymbol("ts:src/far.ts#settings.title", { kind: "method" }),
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
    [
      "a variable holding a wrapped function",
      { kind: "const", derivedBy: [CALL_ARGUMENT_FUNCTION_DERIVED_BY] },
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
    ["a member only its spelling matches", "settings.title", {}],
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

describe("resolveCallGraph — a variable passed by reference", () => {
  const FN = "ts:src/a.ts#fn"
  const LATER = "ts:src/a.ts#later"
  const LATEST = "ts:src/a.ts#latest"

  function heldBy(
    variables: Readonly<Record<string, string>>,
    { wrapped = true, target = "later" } = {},
  ) {
    return resolveCallGraph({
      symbols: [
        makeSymbol(CALLER, { calls: [passed(target)] }),
        makeSymbol(FN),
        ...Object.entries(variables).map(([id, held]) =>
          makeSymbol(id, { kind: "const", calls: [passed(held, 1)] }),
        ),
      ],
      importsByFile: new Map(),
      wrappedReferences: new Set(
        wrapped
          ? Object.entries(variables).map(([id, held]) => makeSymbolCallKey(symbolId(id), 1, held))
          : [],
      ),
    }).symbols.find(({ id }) => id === symbolId(CALLER))?.calls
  }

  it.each([
    ["the wrapper of a function", { [LATER]: "fn" }, "later", LATER],
    ["the wrapper of another's", { [LATER]: "fn", [LATEST]: "later" }, "latest", LATEST],
  ])("is a call where it holds %s", (_, variables, target, resolved) => {
    expect(heldBy(variables, { target })).toEqual([{ target, line: 5, resolved, passed: true }])
  })

  it("is a call where it is another name of a function", () => {
    const { symbols } = resolveCallGraph({
      symbols: [
        makeSymbol(CALLER, { calls: [passed("later")] }),
        makeSymbol(LATER, { kind: "const" }),
        makeSymbol(FN),
      ],
      importsByFile: new Map(),
      returnSources: new Map([[symbolId(LATER), { reference: "fn" }]]),
    })

    expect(symbols.find(({ id }) => id === symbolId(CALLER))?.calls).toEqual([
      { target: "later", line: 5, resolved: LATER, passed: true },
    ])
  })

  it.each([
    ["what a call made of the function", { [LATER]: "fn" }, { wrapped: false }],
    ["the wrapper of no function", { [LATER]: "missing" }, {}],
    ["a wrapper of itself", { [LATER]: "latest", [LATEST]: "later" }, {}],
  ])("is no call where it holds %s", (_, variables, options) => {
    expect(heldBy(variables, options)).toEqual([])
  })
})

describe("resolveCallGraph — a call beside the same name passed on its line", () => {
  it("still gives its receiver the type it returns", () => {
    const [make, put, store] = ["ts:src/a.ts#make", "ts:src/a.ts#Store.put", "ts:src/a.ts#Store"]
    const chained = { target: "make.put", line: 5, resolved: null }
    const { symbols } = resolveCallGraph({
      symbols: [
        makeSymbol(CALLER, { calls: [{ target: "make", line: 5, resolved: null }, chained] }),
        makeSymbol("ts:src/a.ts#passing", { calls: [passed("make")] }),
        makeSymbol(make),
        makeSymbol(store, { kind: "class" }),
        makeSymbol(put, { kind: "method" }),
      ],
      importsByFile: new Map(),
      returnSources: new Map([[symbolId(make), { type: "Store" }]]),
      receiverCalls: new Map([
        [
          makeSymbolCallKey(symbolId(CALLER), 5, "make.put"),
          makeCallSiteKey("src/a.ts", 5, "make"),
        ],
      ]),
    })

    expect(symbols.find(({ id }) => id === symbolId(CALLER))?.calls[1]).toMatchObject({
      target: "make.put",
      resolved: put,
    })
  })
})
