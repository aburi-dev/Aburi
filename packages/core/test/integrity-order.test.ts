import {
  component,
  decorator,
  dependency,
  effect,
  makeIR,
  publicModule,
  rule,
} from "@aburi/test-support"
import type { DeclinedCall, Effect, IR, PublicModule } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { checkIRIntegrity } from "../src/index"
import { makeSymbol, type SymbolOverrides } from "./fixtures/ir"

const FOO = "ts:src/a.ts#foo"

function orderViolations(ir: IR) {
  return checkIRIntegrity(ir).filter((v) => v.invariant === 11)
}

function withPublicModules(...publicModules: PublicModule[]): IR {
  return makeIR({ components: [component({ id: "a", name: "a", publicModules })] })
}

function withSymbol(overrides: SymbolOverrides): IR {
  return makeIR({ symbols: [makeSymbol(FOO, overrides)] })
}

function localEffect(target: string, line: number): Effect {
  return effect({ id: "db.write", target, plugin: "p", line })
}

function propagatedEffect(id: string, target: string): Effect {
  return effect({ id, target, plugin: "p", propagated: true, derivedFrom: ["ts:src/b.ts#callee"] })
}

function declinedAt(target: string, line: number, plugin = "p"): DeclinedCall {
  return { symbolId: FOO, target, line, plugin, reason: "r" }
}

describe("checkIRIntegrity — ordering", () => {
  it.each<[string, () => IR, string]>([
    [
      "components[] by id",
      () =>
        makeIR({
          components: [component({ id: "b", name: "b" }), component({ id: "a", name: "a" })],
        }),
      "components[]",
    ],
    [
      "a Component's publicApi by value",
      () =>
        makeIR({
          components: [component({ id: "a", name: "a", publicApi: ["src/z/**", "src/a/**"] })],
        }),
      "components[id=a].publicApi[]",
    ],
    [
      "a Component's publicApi naming one value twice",
      () =>
        makeIR({
          components: [component({ id: "a", name: "a", publicApi: ["src/a/**", "src/a/**"] })],
        }),
      "components[id=a].publicApi[]",
    ],
    [
      "a Component's public modules by file",
      () => withPublicModules(publicModule("src/b.ts"), publicModule("src/a.ts")),
      "components[id=a].publicModules[]",
    ],
    [
      "a Component's public modules naming one file twice",
      () => withPublicModules(publicModule("src/a.ts"), publicModule("src/a.ts")),
      "components[id=a].publicModules[]",
    ],
    [
      "a public module's names",
      () => withPublicModules(publicModule("src/a.ts", "save", "load")),
      "components[id=a].publicModules[file=src/a.ts].names[]",
    ],
    [
      "a public module's names holding one twice",
      () => withPublicModules(publicModule("src/a.ts", "load", "load")),
      "components[id=a].publicModules[file=src/a.ts].names[]",
    ],
    [
      "a public module's star exports by package",
      () =>
        withPublicModules(
          publicModule("src/a.ts", { name: "*", package: "ws" }, { name: "*", package: "undici" }),
        ),
      "components[id=a].publicModules[file=src/a.ts].names[]",
    ],
    [
      "symbols[] by id",
      () => makeIR({ symbols: [makeSymbol("ts:src/a.ts#z"), makeSymbol("ts:src/a.ts#a")] }),
      "symbols[]",
    ],
    [
      "dependencies[] by (from, to, via)",
      () =>
        makeIR({
          dependencies: [dependency({ from: "b", to: "a" }), dependency({ from: "a", to: "b" })],
        }),
      "dependencies[]",
    ],
    [
      "a Symbol's decorators by line",
      () =>
        withSymbol({
          decorators: [decorator({ name: "B", line: 10 }), decorator({ name: "A", line: 5 })],
        }),
      `symbols[id=${FOO}].decorators[].line`,
    ],
    [
      "a Symbol's rules by line",
      () =>
        withSymbol({ rules: [rule({ type: "guard", line: 5 }), rule({ type: "throw", line: 2 })] }),
      `symbols[id=${FOO}].rules[].line`,
    ],
    [
      "a Symbol's calls by line",
      () =>
        withSymbol({
          calls: [
            { target: "b", line: 5, resolved: null },
            { target: "a", line: 2, resolved: null },
          ],
        }),
      `symbols[id=${FOO}].calls[].line`,
    ],
    [
      "a Symbol's locally-detected effects by line",
      () => withSymbol({ effects: [localEffect("x", 5), localEffect("y", 2)] }),
      `symbols[id=${FOO}].effects[]/local.line`,
    ],
    [
      "an effect's clauses by value",
      () => withSymbol({ effects: [{ ...localEffect("x", 1), clauses: ["where.id", "limit"] }] }),
      `symbols[id=${FOO}].effects[0].clauses[]`,
    ],
    [
      "a Symbol's propagated effects by (id, target)",
      () =>
        withSymbol({
          effects: [propagatedEffect("db.write", "b"), propagatedEffect("db.write", "a")],
        }),
      `symbols[id=${FOO}].effects[]/propagated(id,target)`,
    ],
    [
      "a data model's members by (name, text)",
      () =>
        withSymbol({
          dropped: true,
          dropReason: "type alias",
          shape: [
            { name: "a", text: "| b" },
            { name: "a", text: "| a" },
          ],
        }),
      `symbols[id=${FOO}].shape[]`,
    ],
    [
      "a class's data members by (name, text)",
      () =>
        withSymbol({
          kind: "class",
          fields: [
            { name: "b", text: "b = 1" },
            { name: "a", text: "a = 1" },
          ],
        }),
      `symbols[id=${FOO}].fields[]`,
    ],
    [
      "stats.declinedCalls[] by (symbolId, line, target, plugin)",
      () => {
        const ir = withSymbol({
          calls: [
            { target: "b", line: 2, resolved: null },
            { target: "a", line: 3, resolved: null },
          ],
        })
        ir.stats.declinedCalls = [declinedAt("a", 3), declinedAt("b", 2)]
        return ir
      },
      "stats.declinedCalls[]",
    ],
  ])("reports %s out of order", (_what, build, subject) => {
    expect(orderViolations(build()).map((v) => v.subject)).toEqual([subject])
  })

  it("names the first pair out of order, by value or by line, or the value a list holds twice", () => {
    const byId = makeIR({ symbols: [makeSymbol("ts:src/a.ts#z"), makeSymbol("ts:src/a.ts#a")] })
    expect(orderViolations(byId)[0]?.message).toBe(
      'symbols[] not sorted: "ts:src/a.ts#z" precedes "ts:src/a.ts#a"',
    )
    const byLine = withSymbol({
      rules: [rule({ type: "guard", line: 5 }), rule({ type: "throw", line: 2 })],
    })
    expect(orderViolations(byLine)[0]?.message).toContain("line 5 precedes 2")
    const repeated = makeIR({
      components: [component({ id: "a", name: "a", publicApi: ["src/a/**", "src/a/**"] })],
    })
    expect(orderViolations(repeated)[0]?.message).toBe(
      'components[id=a].publicApi[] not sorted: "src/a/**" appears twice',
    )
  })

  it("takes a star export of each module the scan did not read", () => {
    const ir = withPublicModules(
      publicModule(
        "src/a.ts",
        { name: "*", file: "src/view.astro" },
        { name: "*", package: "undici" },
        { name: "*", package: "ws" },
        "load",
      ),
    )
    expect(orderViolations(ir)).toEqual([])
  })

  it("reports a collection once, however many of its pairs are out of order", () => {
    const ir = makeIR({
      symbols: [
        makeSymbol("ts:src/a.ts#c"),
        makeSymbol("ts:src/a.ts#b"),
        makeSymbol("ts:src/a.ts#a"),
      ],
    })
    expect(orderViolations(ir)).toHaveLength(1)
  })

  it("accepts every collection in order, ties included", () => {
    const ir = withSymbol({
      decorators: [decorator({ name: "B", line: 5 }), decorator({ name: "A", line: 5 })],
      rules: [rule({ type: "guard", line: 2 }), rule({ type: "throw", line: 2 })],
      calls: [
        { target: "b", line: 3, resolved: null },
        { target: "a", line: 3, resolved: null },
      ],
      effects: [
        localEffect("z", 4),
        localEffect("y", 4),
        propagatedEffect("db.read", "z"),
        propagatedEffect("db.write", "a"),
      ],
    })
    ir.stats.declinedCalls = [
      declinedAt("a", 3, "p"),
      declinedAt("a", 3, "q"),
      declinedAt("a", 3, "q"),
      declinedAt("b", 3, "p"),
    ]
    expect(checkIRIntegrity(ir)).toEqual([])
  })
})

describe("checkIRIntegrity — stats.declinedCalls[] order", () => {
  const BAR = "ts:src/a.ts#bar"
  const at = (symbolId: string, line: number): DeclinedCall => ({
    symbolId,
    target: "q",
    line,
    plugin: "p",
    reason: "r",
  })

  function declining(entries: DeclinedCall[]): IR {
    const calls = [9, 10].map((line) => ({ target: "q", line, resolved: null }))
    const ir = makeIR({ symbols: [makeSymbol(BAR, { calls }), makeSymbol(FOO, { calls })] })
    ir.stats.declinedCalls = entries
    return ir
  }

  it.each([
    ["line 9 before line 10, compared as numbers", [at(FOO, 9), at(FOO, 10)]],
    ["a later symbolId on a smaller line", [at(BAR, 10), at(FOO, 9)]],
  ])("accepts %s", (_what, entries) => {
    expect(checkIRIntegrity(declining(entries))).toEqual([])
  })

  it("reports line 10 before line 9", () => {
    expect(orderViolations(declining([at(FOO, 10), at(FOO, 9)])).map((v) => v.subject)).toEqual([
      "stats.declinedCalls[]",
    ])
  })
})

describe("checkIRIntegrity — effect segmentation", () => {
  const missingLine = localEffect("y", 1)
  delete missingLine.line

  it.each<[string, Effect[], string]>([
    [
      "a locally-detected effect after a propagated one",
      [propagatedEffect("db.write", "x"), localEffect("y", 5)],
      "locally-detected entry appears after a propagated entry (db.write/y)",
    ],
    [
      "a propagated effect that carries a line",
      [{ ...propagatedEffect("db.write", "x"), line: 3 }],
      "propagated entry (db.write/x) carries line=3",
    ],
    [
      "a propagated effect without derivedFrom",
      [effect({ id: "db.write", target: "x", plugin: "p", propagated: true })],
      "propagated entry (db.write/x) missing non-empty derivedFrom",
    ],
    [
      "a propagated effect with an empty derivedFrom",
      [{ ...propagatedEffect("db.write", "x"), derivedFrom: [] }],
      "propagated entry (db.write/x) missing non-empty derivedFrom",
    ],
    [
      "a locally-detected effect without a line",
      [missingLine],
      "locally-detected entry (db.write/y) missing line",
    ],
    [
      "a propagated effect that carries clauses",
      [{ ...propagatedEffect("db.write", "x"), clauses: ["where"] }],
      "propagated entry (db.write/x) carries clauses",
    ],
    [
      "an effect that lists no clause",
      [{ ...localEffect("y", 5), clauses: [] }],
      "entry (db.write/y) carries no clause in clauses",
    ],
  ])("reports %s", (_what, effects, message) => {
    const violations = orderViolations(withSymbol({ effects }))
    expect(violations).toHaveLength(1)
    expect(violations[0]?.message).toContain(message)
  })
})
