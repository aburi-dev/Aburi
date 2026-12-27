import { logicFingerprint } from "@aburi/core"
import {
  changed,
  effect,
  emptySummary,
  fp,
  makeDiff,
  makeIR,
  makeSymbol,
  movedChanged,
  publicName,
  publicNamesChanged,
  rule,
  symbolId,
  useScratchWorkspace,
} from "@aburi/test-support"
import type {
  DiffResult,
  Effect,
  EffectId,
  IR,
  Symbol as IRSymbol,
  LogicRename,
  SymbolChange,
  SymbolRemoved,
  SymbolUnknown,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  type ChangeScope,
  changeScope,
  DEFAULT_OUTPUT_DIRNAME,
  EVERY_CHANGE,
  EXIT,
  type ExitCode,
  evaluateClause,
  evaluateFailOn,
  FailOnParseError,
  formatTriggered,
  parseFailOn,
} from "../src"
import { parseFailOnScope } from "../src/cli-options"
import { uncountedDuplicates, uncountedRenames } from "../src/fail-on"
import { documentWith, symbolFor } from "./ir-documents"
import { runCliIn } from "./run-cli"
import { filesUnder, writeEarlierReports, writeIRs } from "./workspace"

const workspace = useScratchWorkspace("fail-on")

const SYMBOL = makeSymbol({ id: "ts:src/a.ts#A", name: "A" })

function diffWith(symbols: SymbolChange[]): DiffResult {
  return makeDiff({ symbols, summary: emptySummary() })
}

function changedEntries(count: number): SymbolChange[] {
  return Array.from({ length: count }, (_, i) =>
    changed(makeSymbol({ id: `ts:src/a.ts#f${i}`, name: `f${i}` })),
  )
}

function removedEntry(
  name: string,
  duplicate: Pick<SymbolRemoved, "duplicateOf"> = {},
): SymbolRemoved {
  return {
    status: "removed",
    symbol: makeSymbol({ id: `ts:src/a.ts#${name}`, name }),
    ...duplicate,
  }
}

const DUPLICATE = { duplicateOf: symbolId("ts:src/fixtures.ts#emptyIR") }
const BARE = { duplicateOf: null }

const NON_TEST = changeScope({ nonTest: true, exported: false })

function evaluation(spec: string, diff: DiffResult, scope?: ChangeScope) {
  const [clause] = parseFailOn(spec)
  if (clause === undefined) throw new Error(`no clause in ${spec}`)
  return evaluateClause(clause, diff, scope)
}

function observed(spec: string, diff: DiffResult): number {
  return evaluation(spec, diff).observed
}

describe("parseFailOn — the grammar", () => {
  it.each([
    ["changed", [{ token: "changed", threshold: null }]],
    [
      "added,removed,changed",
      [
        { token: "added", threshold: null },
        { token: "removed", threshold: null },
        { token: "changed", threshold: null },
      ],
    ],
    ["changed:>10", [{ token: "changed", threshold: 10 }]],
    ["dropped-toggled:to-kept", [{ token: "dropped-toggled:to-kept", threshold: null }]],
    ["dropped-toggled:to-kept:>3", [{ token: "dropped-toggled:to-kept", threshold: 3 }]],
    ["removed:duplicate:>2", [{ token: "removed:duplicate", threshold: 2 }]],
    ["logic-changed:renamed:>2", [{ token: "logic-changed:renamed", threshold: 2 }]],
    ["effect-added", [{ token: "effect-added", threshold: null }]],
    ["effect-added:>2", [{ token: "effect-added", threshold: 2 }]],
    ["effect-added:db.write", [{ token: "effect-added:db.write", threshold: null }]],
    ["effect-added:db.write:>10", [{ token: "effect-added:db.write", threshold: 10 }]],
    [
      "effect-removed:x-kafka:produce:>1",
      [{ token: "effect-removed:x-kafka:produce", threshold: 1 }],
    ],
    ["middleware-removed", [{ token: "middleware-removed", threshold: null }]],
    ["route-removed:>3", [{ token: "route-removed", threshold: 3 }]],
    ["route-changed", [{ token: "route-changed", threshold: null }]],
    [
      "api-changed, syntax-changed",
      [
        { token: "api-changed", threshold: null },
        { token: "syntax-changed", threshold: null },
      ],
    ],
  ])("reads %s", (spec, clauses) => {
    expect(parseFailOn(spec)).toEqual(clauses)
  })

  it.each([
    [
      "an empty string",
      "",
      "expected at least one clause; an empty --fail-on value would silently disable the CI gate.",
    ],
    [
      "a single comma",
      ",",
      "expected at least one clause; an empty --fail-on value would silently disable the CI gate.",
    ],
    [
      "a comma-only value",
      ",,",
      "expected at least one clause; an empty --fail-on value would silently disable the CI gate.",
    ],
    [
      "a trailing comma",
      "added,",
      "clause 2 of 2 is empty; remove the extra comma or write the clause.",
    ],
    ["a leading comma", ",added", "clause 1 of 2 is empty"],
    ["two commas in a row", "added:>1,,removed", "clause 2 of 3 is empty"],
    ["a blank clause", "added, ,removed", "clause 2 of 3 is empty"],
    ["an unknown token", "bogus", 'unknown token "bogus"'],
    [
      "an unknown token among others",
      "added,bogus,removed",
      'clause 2 of 3: unknown token "bogus"',
    ],
    [
      "an unsupported comparator",
      "changed:>=10",
      'threshold must use ">N" form (e.g. changed:>10); got ">=10"',
    ],
    [
      "a threshold with no comparator",
      "changed:5",
      'threshold must use ">N" form (e.g. changed:>10); got "5"',
    ],
    [
      "a less-than threshold",
      "changed:<5",
      'threshold must use ">N" form (e.g. changed:>10); got "<5"',
    ],
    [
      "a non-integer threshold",
      "changed:>abc",
      'threshold must be a non-negative integer; got "abc"',
    ],
    ["a negative threshold", "changed:>-1", 'threshold must be a non-negative integer; got "-1"'],
    ["a misspelt subtype", "dropped-toggled:to-kep", 'unknown token "dropped-toggled:to-kep"'],
    [
      "an effect id no core effect has",
      "effect-added:db.wirte",
      '"db.wirte" is no effect id; write a core one, such as effect-added:db.write (`aburi vocab effects` lists them), or a plugin\'s, such as effect-added:x-kafka:produce',
    ],
    ["an effect clause with an empty id", "effect-removed:", '"" is no effect id'],
    [
      "an effect clause's threshold with no comparator",
      "effect-added:db.write:10",
      'threshold must use ">N" form (e.g. changed:>10); got "10"',
    ],
    [
      "an id on a clause that takes none",
      "route-removed:/users",
      'unknown token "route-removed:/users"',
    ],
  ])("refuses %s, quoting the whole value", (_, spec, reason) => {
    const parse = () => parseFailOn(spec)
    expect(parse).toThrow(FailOnParseError)
    expect(parse).toThrow(`--fail-on value "${spec}" is invalid: ${reason}`)
  })
})

describe("evaluateClause — what a clause counts", () => {
  it.each([
    ["changed", 1, true],
    ["changed", 0, false],
    ["changed:>10", 10, false],
    ["changed:>10", 11, true],
  ])("%s over %i changed entries", (spec, count, triggered) => {
    expect(evaluation(spec, diffWith(changedEntries(count)))).toMatchObject({
      triggered,
      observed: count,
    })
  })

  it("names each entry it counted by the id the head gives it, in the diff's order", () => {
    const moved = movedChanged(
      makeSymbol({ id: "ts:src/old.ts#f", name: "f" }),
      makeSymbol({ id: "ts:src/new.ts#f", name: "f" }),
      { apiChanged: true },
    )
    const diff = diffWith([removedEntry("gone"), moved, changed(SYMBOL, { apiChanged: true })])
    expect(evaluation("api-changed", diff).symbols).toEqual(["ts:src/new.ts#f", "ts:src/a.ts#A"])
    expect(evaluation("removed", diff).symbols).toEqual(["ts:src/a.ts#gone"])
  })

  it("leaves a removed duplicate of a head Symbol to removed:duplicate", () => {
    const diff = diffWith([
      removedEntry("bare", BARE),
      removedEntry("duplicate", DUPLICATE),
      removedEntry("written-before-duplicates"),
    ])
    expect(evaluation("removed", diff).symbols).toEqual([
      "ts:src/a.ts#bare",
      "ts:src/a.ts#written-before-duplicates",
    ])
    expect(evaluation("removed:duplicate", diff).symbols).toEqual(["ts:src/a.ts#duplicate"])
    expect(
      evaluateFailOn(parseFailOn("removed"), diffWith([removedEntry("duplicate", DUPLICATE)]))
        .firstTriggered,
    ).toBeNull()
  })

  it.each([
    ["removed", ["ts:src/a.ts#duplicate"]],
    ["removed:>3", ["ts:src/a.ts#duplicate"]],
    ["changed,removed", ["ts:src/a.ts#duplicate"]],
    ["removed,removed:duplicate", []],
    ["removed:duplicate:>3", []],
    ["changed", []],
  ])("under %s, leaves uncounted the duplicates %j", (spec, ids) => {
    const diff = diffWith([removedEntry("bare", BARE), removedEntry("duplicate", DUPLICATE)])
    expect(uncountedDuplicates(parseFailOn(spec), diff)).toEqual(ids)
  })

  it("leaves a duplicate in a test file out of the uncounted ones under the non-test scope", () => {
    const inTestFile = removedEntry("fixture", DUPLICATE)
    const diff = diffWith([
      removedEntry("duplicate", DUPLICATE),
      { ...inTestFile, symbol: { ...inTestFile.symbol, inTestFile: true } },
    ])
    expect(uncountedDuplicates(parseFailOn("removed"), diff, NON_TEST)).toEqual([
      "ts:src/a.ts#duplicate",
    ])
  })

  it("leaves a logic change renames alone account for to logic-changed:renamed", () => {
    const renamed = (name: string, logicRenames?: LogicRename[]) =>
      changed(makeSymbol({ id: `ts:src/a.ts#${name}`, name }), {
        logicChanged: true,
        ...(logicRenames === undefined ? {} : { logicRenames }),
      })
    const moved = movedChanged(
      makeSymbol({ id: "ts:src/old.ts#moved", name: "moved" }),
      makeSymbol({ id: "ts:src/new.ts#moved", name: "moved" }),
      { logicChanged: true, logicRenames: [{ kind: "parameter", from: "list", to: "items" }] },
    )
    const diff = diffWith([
      renamed("unexplained", []),
      renamed("renamed", [{ kind: "field", from: "A.rows", to: "A.records" }]),
      renamed("written-before-renames"),
      moved,
    ])
    expect(evaluation("logic-changed", diff).symbols).toEqual([
      "ts:src/a.ts#unexplained",
      "ts:src/a.ts#written-before-renames",
    ])
    expect(evaluation("logic-changed:renamed", diff).symbols).toEqual([
      "ts:src/a.ts#renamed",
      "ts:src/new.ts#moved",
    ])
  })

  it.each([
    ["logic-changed", ["ts:src/a.ts#renamed"]],
    ["logic-changed:>3", ["ts:src/a.ts#renamed"]],
    ["logic-changed,logic-changed:renamed", []],
    ["changed", []],
  ])("under %s, leaves uncounted the renamed logic changes %j", (spec, ids) => {
    const diff = diffWith([
      changed(SYMBOL, { logicChanged: true, logicRenames: [] }),
      changed(makeSymbol({ id: "ts:src/a.ts#renamed", name: "renamed" }), {
        logicChanged: true,
        logicRenames: [{ kind: "parameter", from: "list", to: "items" }],
      }),
    ])
    expect(uncountedRenames(parseFailOn(spec), diff)).toEqual(ids)
  })

  it("leaves a renamed logic change in a test file out of the uncounted ones under the non-test scope", () => {
    const renamed = (id: string, inTestFile: boolean): SymbolChange => {
      const symbol = makeSymbol({ id, name: "count", ...(inTestFile ? { inTestFile } : {}) })
      return changed(symbol, {
        logicChanged: true,
        logicRenames: [{ kind: "parameter", from: "list", to: "items" }],
      })
    }
    const diff = diffWith([
      renamed("ts:src/a.ts#count", false),
      renamed("ts:src/a.test.ts#count", true),
    ])
    expect(uncountedRenames(parseFailOn("logic-changed"), diff, NON_TEST)).toEqual([
      "ts:src/a.ts#count",
    ])
  })

  it("counts the changes whose delta moved the axis, and only those", () => {
    const diff = diffWith([
      changed(SYMBOL, { apiChanged: true }),
      changed(SYMBOL, { logicChanged: true }),
    ])
    expect(observed("api-changed", diff)).toBe(1)
    expect(observed("logic-changed", diff)).toBe(1)
    expect(observed("syntax-changed", diff)).toBe(0)
  })

  it("counts a moved Symbol that serves other endpoints as an API change, once", () => {
    const diff = diffWith([
      movedChanged(SYMBOL, SYMBOL, { routesChanged: true }),
      movedChanged(SYMBOL, SYMBOL, { apiChanged: true, routesChanged: true }),
      movedChanged(SYMBOL, SYMBOL, { logicChanged: true, routesChanged: false }),
    ])
    expect(observed("api-changed", diff)).toBe(2)
  })

  it.each([
    ["confidence", "confidenceChanged", "confidence-changed"],
    ["data model's members", "shapeChanged", "shape-changed"],
  ] as const)(
    "counts a %s move on changed and moved+changed entries, and on nothing older",
    (_, flag, token) => {
      const diff = diffWith([
        changed(SYMBOL, { [flag]: true }),
        movedChanged(SYMBOL, SYMBOL, { [flag]: true }),
        changed(SYMBOL, { syntaxChanged: true }),
      ])
      expect(observed(token, diff)).toBe(2)
      expect(
        evaluateFailOn(parseFailOn("api-changed,logic-changed"), diff).firstTriggered,
      ).toBeNull()
      expect(evaluateFailOn(parseFailOn(`${token}:>2`), diff).firstTriggered).toBeNull()
    },
  )

  it("counts each dropped-toggled direction apart", () => {
    const diff = diffWith([
      { status: "dropped-toggled", direction: "to-dropped", before: SYMBOL, after: SYMBOL },
      { status: "dropped-toggled", direction: "to-kept", before: SYMBOL, after: SYMBOL },
      { status: "dropped-toggled", direction: "to-kept", before: SYMBOL, after: SYMBOL },
    ])
    expect(observed("dropped-toggled", diff)).toBe(3)
    expect(observed("dropped-toggled:to-dropped", diff)).toBe(1)
    expect(observed("dropped-toggled:to-kept", diff)).toBe(2)
  })

  it("counts unknown off the entries, so a diff written before the counter answers the same", () => {
    const unknown: SymbolUnknown = {
      status: "unknown",
      symbol: SYMBOL,
      absentFrom: "head",
      reason: "parse-failed",
    }
    expect(observed("unknown", diffWith([unknown, unknown]))).toBe(2)
  })
})

describe("evaluateClause — the names a package exports", () => {
  const file = "src/index.ts"
  const NAMES = makeDiff({
    symbols: [changed(SYMBOL, { apiChanged: true })],
    components: {
      added: [],
      removed: [],
      changed: [
        publicNamesChanged(
          "lib",
          { file, after: publicName("fresh"), newSymbols: true },
          { file, baseFile: "src/main.ts", before: publicName("load") },
          { file, before: publicName("save"), unread: ["src/db.ts"] },
        ),
      ],
    },
  })

  it.each([
    ["all", EVERY_CHANGE],
    ["non-test", NON_TEST],
    [
      "exported",
      changeScope({ nonTest: false, exported: true }, { base: makeIR(), head: makeIR() }),
    ],
  ])(
    "count under api-changed in the %s scope, less those gained with their Symbol and those a side did not read",
    (_scope, scope) => {
      const { observed, publicNames } = evaluation("api-changed", NAMES, scope)
      expect(publicNames.map(({ component, change }) => [component, change.before?.name])).toEqual([
        ["lib", "load"],
      ])
      expect(observed).toBe(scope === EVERY_CHANGE || scope === NON_TEST ? 2 : 1)
    },
  )

  it.each(["changed", "removed", "logic-changed", "syntax-changed"])(
    "count under no %s",
    (token) => {
      expect(evaluation(token, NAMES).publicNames).toEqual([])
    },
  )

  it("weigh against a threshold with the Symbols", () => {
    expect(evaluation("api-changed:>1", NAMES).triggered).toBe(true)
    expect(evaluation("api-changed:>2", NAMES).triggered).toBe(false)
  })

  it("are named under the line before the Symbols, by what became of each", () => {
    const diff = makeDiff({
      symbols: NAMES.symbols,
      components: {
        added: [],
        removed: [],
        changed: [
          publicNamesChanged(
            "lib",
            { file, baseFile: "src/main.ts", before: publicName("load") },
            { file, before: publicName("save"), after: publicName("save") },
            { file, after: publicName("read") },
          ),
        ],
      },
    })
    const { firstTriggered } = evaluateFailOn(parseFailOn("api-changed"), diff)
    if (firstTriggered === null) throw new Error("nothing tripped")
    expect(formatTriggered(firstTriggered).split("\n")).toEqual([
      "--fail-on api-changed tripped (observed: 4 api-changed)",
      "  lib export load lost (src/main.ts)",
      "  lib export save led elsewhere (src/index.ts)",
      "  lib export read gained (src/index.ts)",
      "  ts:src/a.ts#A",
    ])
  })
})

describe("evaluateClause — the effects a Symbol gains and loses", () => {
  const made = (id: EffectId, target: string, line = 1): Effect =>
    effect({ id, target, plugin: "@aburi/effects-prisma", line })
  const inherited = (id: EffectId, target: string): Effect =>
    effect({ id, target, plugin: "@aburi/effects-prisma", propagated: true })
  const READ = made("db.read", "prisma.order.findMany")
  const WRITE = made("db.write", "prisma.order.create")
  const holding = (...effects: Effect[]) => makeSymbol({ ...SYMBOL, effects })
  const from = (before: Effect[], after: Effect[], renames?: LogicRename[]) =>
    changed(
      holding(...before),
      { logicChanged: true, ...(renames === undefined ? {} : { logicRenames: renames }) },
      { effects: after },
    )

  it.each<[string, SymbolChange, string[], string[]]>([
    ["an added Symbol", { status: "added", symbol: holding(WRITE) }, ["db.write"], []],
    ["a removed Symbol", { status: "removed", symbol: holding(WRITE), ...BARE }, [], ["db.write"]],
    [
      "a removed duplicate, whose body a head Symbol holds",
      { status: "removed", symbol: holding(WRITE), ...DUPLICATE },
      [],
      [],
    ],
    [
      "a Symbol one side could not read",
      { status: "unknown", symbol: holding(WRITE), absentFrom: "head", reason: "parse-failed" },
      [],
      [],
    ],
    [
      "a pair whose filter alone moved",
      {
        status: "dropped-toggled",
        direction: "to-dropped",
        before: holding(WRITE),
        after: holding(WRITE),
      },
      [],
      [],
    ],
    ["a pair whose effect moved line", from([WRITE], [{ ...WRITE, line: 9 }]), [], []],
    ["a pair that makes a call more", from([WRITE], [WRITE, WRITE]), ["db.write"], []],
    ["a pair whose write became a read", from([WRITE], [READ]), ["db.read"], ["db.write"]],
    [
      "a pair whose write names another table",
      from([WRITE], [made("db.write", "prisma.user.create")]),
      ["db.write"],
      ["db.write"],
    ],
    [
      "a pair that comes to an effect through a call",
      from([], [inherited("db.write", "prisma.order.create")]),
      ["db.write"],
      [],
    ],
    [
      "a pair that hands its effect to a function it calls",
      from([WRITE, WRITE], [inherited("db.write", "prisma.order.create")]),
      [],
      [],
    ],
    [
      "a pair whose names alone moved, in the target too",
      from(
        [WRITE],
        [made("db.write", "db.order.create")],
        [{ kind: "parameter", from: "prisma", to: "db" }],
      ),
      [],
      [],
    ],
  ])("read of %s", (_, change, gained, lost) => {
    const diff = diffWith([change])
    const kinds = (token: string) =>
      (["db.read", "db.write"] as const).filter((id) => observed(`${token}:${id}`, diff) === 1)
    expect({ gained: kinds("effect-added"), lost: kinds("effect-removed") }).toEqual({
      gained,
      lost,
    })
  })

  it("counts a Symbol once and says what it gained, three effects at most", () => {
    const gained = ["create", "update", "delete", "upsert", "createMany"].map((method) =>
      made("db.write", `prisma.order.${method}`),
    )
    const diff = diffWith([from([READ], [READ, ...gained])])
    const { firstTriggered } = evaluateFailOn(parseFailOn("effect-added:db.write"), diff)
    if (firstTriggered === null) throw new Error("nothing tripped")
    expect(formatTriggered(firstTriggered)).toBe(
      [
        "--fail-on effect-added:db.write tripped (observed: 1 effect-added:db.write)",
        "  ts:src/a.ts#A (db.write prisma.order.create, db.write prisma.order.update, db.write prisma.order.delete and 2 more)",
      ].join("\n"),
    )
  })
})

describe("evaluateClause — what a request meets", () => {
  const handler = (name: string, overrides: Partial<IRSymbol> = {}) =>
    makeSymbol({
      id: `ts:src/a.ts#${name}`,
      name,
      routes: [{ protocol: "http", method: "GET", path: `/${name}` }],
      ...overrides,
    })
  const internal = { visibility: "internal" } as const
  const inTestFile = { inTestFile: true } as const
  const guarded = { middleware: ["requireUser"] }

  /** What the base serves, test code by its file or by its own mark included; the head drops, moves or bares each. */
  const BASE = makeIR({
    symbols: [
      handler("open", guarded),
      handler("internal", { ...guarded, ...internal }),
      handler("fixture", { ...guarded, ...inTestFile }),
      handler("inline_test", { ...guarded, testCode: true }),
    ],
  })
  const without = BASE.symbols.map((symbol): SymbolChange => ({ status: "removed", symbol }))
  const editedTo = (after: (symbol: IRSymbol) => Partial<IRSymbol>) => {
    const head = BASE.symbols.map((symbol) => ({ ...symbol, ...after(symbol) }))
    const changes = BASE.symbols.map((symbol) =>
      changed(symbol, { logicChanged: true }, after(symbol)),
    )
    return { head, changes }
  }
  const EDITS = {
    "route-removed": { head: [], changes: without },
    "route-changed": editedTo((symbol) => ({
      routes: [{ protocol: "http", method: "POST", path: `/${symbol.name}` }],
    })),
    "middleware-removed": editedTo(() => ({ middleware: [] })),
  }

  it.each([
    ["route-removed", "all", 4],
    ["route-removed", "non-test", 2],
    ["route-removed", "exported", 4],
    ["route-changed", "all", 4],
    ["route-changed", "non-test", 2],
    ["route-changed", "exported", 4],
    ["middleware-removed", "all", 4],
    ["middleware-removed", "non-test", 2],
    ["middleware-removed", "exported", 4],
  ] as const)(
    "%s in the %s scope counts %i, for no request asks whether a module exports its handler",
    (token, scope, count) => {
      const { head, changes } = EDITS[token]
      const documents = { base: BASE, head: makeIR({ symbols: head }) }
      const asked = { nonTest: scope === "non-test", exported: scope === "exported" }
      const { firstTriggered } = evaluateFailOn(
        parseFailOn(token),
        diffWith(changes),
        changeScope(asked, documents),
        documents,
      )
      if (firstTriggered === null) throw new Error("nothing tripped")
      expect(firstTriggered.observed).toBe(count)
      expect(firstTriggered.changes).toHaveLength(count)
      expect(formatTriggered(firstTriggered).split("\n")[0]).toBe(
        `--fail-on ${token} tripped (observed: ${count} ${token}${asked.nonTest ? " outside test code" : ""})`,
      )
    },
  )

  it.each(["middleware-removed", "route-removed", "route-changed"])(
    "%s needs the compared documents",
    (token) => {
      expect(() => evaluation(token, diffWith([]))).toThrow(TypeError)
    },
  )

  it("weighs route-removed by the routes, however many one Symbol served", () => {
    const routes = ["/a", "/b", "/c"].map((path) => ({
      protocol: "http" as const,
      method: "GET" as const,
      path,
    }))
    const base = makeIR({ symbols: [handler("open", { routes })] })
    const diff = diffWith(base.symbols.map((symbol) => ({ status: "removed", symbol })))
    const tripped = (spec: string) =>
      evaluateFailOn(parseFailOn(spec), diff, undefined, { base, head: makeIR() }).firstTriggered
    expect(tripped("route-removed:>2")?.observed).toBe(3)
    expect(tripped("route-removed:>3")).toBeNull()
  })
})

describe("evaluateClause — the directives modules open with", () => {
  const DIRECTIVES = makeDiff({
    symbols: [changed(SYMBOL, { apiChanged: true })],
    moduleDirectives: [
      { file: "app/page.tsx", added: ["use cache", "use server"], removed: ["use client"] },
      { file: "test/mock.tsx", added: ["use client"], removed: [] },
    ],
  })
  const mocked = makeIR({
    symbols: [makeSymbol({ id: "ts:test/mock.tsx#mock", name: "mock", inTestFile: true })],
  })

  it.each<[string, { nonTest: boolean; exported: boolean }, string[], number]>([
    ["every", { nonTest: false, exported: false }, ["app/page.tsx", "test/mock.tsx"], 3],
    ["the non-test", { nonTest: true, exported: false }, ["app/page.tsx"], 2],
    ["the exported", { nonTest: false, exported: true }, ["app/page.tsx", "test/mock.tsx"], 2],
  ])("count a module once under api-changed in %s scope", (_scope, asked, files, counted) => {
    const scope = changeScope(asked, { base: mocked, head: mocked })
    const { observed, modules } = evaluation("api-changed", DIRECTIVES, scope)
    expect(modules.map(({ file }) => file)).toEqual(files)
    expect(observed).toBe(counted)
  })

  it.each([
    [
      "the head declares outside test code",
      "test/mock.tsx",
      false,
      ["app/page.tsx", "test/mock.tsx"],
    ],
    ["the base alone declares in, in test code", "src/a.ts", false, ["app/page.tsx"]],
    ["the head declares in test code", "test/mock.tsx", true, ["app/page.tsx"]],
  ])("judge, in the non-test scope, a module %s by it", (_label, file, inTestFile, files) => {
    const symbol = makeSymbol({
      id: `ts:${file}#made`,
      name: "made",
      ...(inTestFile && { inTestFile }),
    })
    const head = makeIR({ symbols: [symbol] })
    const scope = changeScope({ nonTest: true, exported: false }, { base: mocked, head })

    const { modules } = evaluation("api-changed", DIRECTIVES, scope)
    expect(modules.map((module) => module.file)).toEqual(files)
  })

  it.each(["changed", "removed", "logic-changed", "syntax-changed"])(
    "count under no %s",
    (token) => {
      expect(evaluation(token, DIRECTIVES).modules).toEqual([])
    },
  )

  it("are named under the line before the Symbols", () => {
    const { firstTriggered } = evaluateFailOn(parseFailOn("api-changed"), DIRECTIVES)
    if (firstTriggered === null) throw new Error("nothing tripped")
    expect(formatTriggered(firstTriggered).split("\n")).toEqual([
      "--fail-on api-changed tripped (observed: 3 api-changed)",
      '  app/page.tsx lost "use client", gained "use cache", gained "use server"',
      '  test/mock.tsx gained "use client"',
      "  ts:src/a.ts#A",
    ])
  })
})

describe("evaluateClause — the non-test scope", () => {
  const inTest = (file: string, name: string) =>
    makeSymbol({ id: `ts:${file}#${name}`, name, inTestFile: true })
  const outside = (file: string, name: string) => makeSymbol({ id: `ts:${file}#${name}`, name })

  it("leaves out the entries of test code, judging a pair by its head", () => {
    const marked = makeSymbol({
      id: "rs:src/lib.rs#tests.check",
      name: "tests.check",
      testCode: true,
    })
    const diff = diffWith([
      { status: "removed", symbol: inTest("src/a.test.ts", "fixture") },
      { status: "removed", symbol: marked },
      removedEntry("gone", BARE),
      movedChanged(inTest("src/a.test.ts", "parse"), outside("src/parse.ts", "parse"), {
        apiChanged: true,
      }),
      movedChanged(outside("src/b.ts", "mock"), inTest("test/mock.ts", "mock"), {
        apiChanged: true,
      }),
    ])
    expect(evaluation("removed", diff, NON_TEST).symbols).toEqual(["ts:src/a.ts#gone"])
    expect(evaluation("api-changed", diff, NON_TEST).symbols).toEqual(["ts:src/parse.ts#parse"])
    expect(evaluation("removed", diff).observed).toBe(3)
    expect(evaluation("api-changed", diff, EVERY_CHANGE).observed).toBe(2)
  })
})

describe("evaluateClause — the exported scope", () => {
  const symbol = (name: string, overrides: Partial<IRSymbol> = {}) =>
    makeSymbol({ id: `ts:src/a.ts#${name}`, name, ...overrides })
  const internal = { visibility: "internal" } as const
  const removed = (gone: IRSymbol): SymbolChange => ({ status: "removed", symbol: gone })
  const added = (made: IRSymbol): SymbolChange => ({ status: "added", symbol: made })

  const BASE = [
    symbol("helper", internal),
    symbol("Store", internal),
    symbol("Store.get"),
    symbol("Api"),
    symbol("Api.list"),
    symbol("Api::create"),
    symbol("Api.#secret", { visibility: "private" }),
    symbol("Api.guard", { visibility: "protected" }),
    symbol("api"),
    symbol("api.v1.get"),
    symbol("<module>", { kind: "module", ...internal }),
  ]

  it("counts a removal of what another module can reach by name, and of nothing else", () => {
    const base = makeIR({ symbols: BASE })
    const diff = diffWith(BASE.map(removed))
    const scope = changeScope({ nonTest: false, exported: true }, { base, head: makeIR() })
    expect(evaluation("removed", diff, scope).symbols).toEqual([
      "ts:src/a.ts#Api",
      "ts:src/a.ts#Api.list",
      "ts:src/a.ts#Api::create",
      "ts:src/a.ts#api",
      "ts:src/a.ts#api.v1.get",
    ])
  })

  it("reads an added Symbol in the head and an unknown one where it is present", () => {
    const head = makeIR({
      symbols: [symbol("made"), symbol("Hidden", internal), symbol("Hidden.m")],
    })
    const base = makeIR({ symbols: [symbol("lost", internal), symbol("kept")] })
    const diff = diffWith([
      added(symbol("made")),
      added(symbol("Hidden.m")),
      {
        status: "unknown",
        symbol: symbol("lost", internal),
        absentFrom: "head",
        reason: "parse-failed",
      },
      { status: "unknown", symbol: symbol("kept"), absentFrom: "head", reason: "parse-failed" },
    ])
    const scope = changeScope({ nonTest: false, exported: true }, { base, head })
    expect(evaluation("added", diff, scope).symbols).toEqual(["ts:src/a.ts#made"])
    expect(evaluation("unknown", diff, scope).symbols).toEqual(["ts:src/a.ts#kept"])
  })

  it("counts a pair whose Symbol either side exports, so un-exporting one counts", () => {
    const base = makeIR({
      symbols: [symbol("closed"), symbol("opened", internal), symbol("kept", internal)],
    })
    const head = makeIR({
      symbols: [symbol("closed", internal), symbol("opened"), symbol("kept", internal)],
    })
    const diff = diffWith([
      changed(symbol("closed"), { visibilityChanged: true }, internal),
      changed(symbol("opened", internal), { visibilityChanged: true }, { visibility: "public" }),
      changed(symbol("kept", internal), { logicChanged: true }),
    ])
    const scope = changeScope({ nonTest: false, exported: true }, { base, head })
    expect(evaluation("changed", diff, scope).symbols).toEqual([
      "ts:src/a.ts#closed",
      "ts:src/a.ts#opened",
    ])
  })

  it("narrows with the non-test scope, each leaving out what it leaves out", () => {
    const exported = symbol("shared")
    const fixture = makeSymbol({
      id: "ts:src/a.test.ts#fixture",
      name: "fixture",
      inTestFile: true,
    })
    const base = makeIR({ symbols: [exported, fixture, symbol("helper", internal)] })
    const diff = diffWith(base.symbols.map(removed))
    const scope = changeScope({ nonTest: true, exported: true }, { base, head: makeIR() })
    expect(evaluation("removed", diff, scope).symbols).toEqual(["ts:src/a.ts#shared"])
  })

  it("needs the compared documents to read what a module exports", () => {
    expect(() => changeScope({ nonTest: false, exported: true })).toThrow(TypeError)
  })
})

describe("parseFailOnScope", () => {
  it.each<[string, { nonTest: boolean; exported: boolean }]>([
    ["all", { nonTest: false, exported: false }],
    ["non-test", { nonTest: true, exported: false }],
    ["exported", { nonTest: false, exported: true }],
    ["non-test,exported", { nonTest: true, exported: true }],
    ["exported, non-test", { nonTest: true, exported: true }],
    ["exported,exported", { nonTest: false, exported: true }],
  ])("reads %j", (value, scope) => {
    expect(parseFailOnScope(value)).toEqual(scope)
  })

  it.each(["tests", "all,non-test", "non-test,", "", "Exported"])("refuses %j", (value) => {
    expect(() => parseFailOnScope(value)).toThrow(
      "--fail-on-scope must be all, or one or both of non-test | exported, comma-separated",
    )
  })
})

describe("evaluateFailOn — which clause trips", () => {
  it("returns the first clause that trips, and every clause's count", () => {
    const diff = diffWith([...changedEntries(2), removedEntry("gone", BARE)])
    const { firstTriggered, evaluations } = evaluateFailOn(
      parseFailOn("added,changed,removed"),
      diff,
    )
    expect(firstTriggered).toEqual({
      clause: { token: "changed", threshold: null },
      observed: 2,
      publicNames: [],
      modules: [],
      routes: [],
      symbols: ["ts:src/a.ts#f0", "ts:src/a.ts#f1"],
      changes: diff.symbols.slice(0, 2),
      evidence: new Map(),
      scope: EVERY_CHANGE,
    })
    expect(evaluations.map((e) => [e.clause.token, e.observed, e.triggered])).toEqual([
      ["added", 0, false],
      ["changed", 2, true],
      ["removed", 1, true],
    ])
  })

  it("returns null when nothing trips", () => {
    expect(evaluateFailOn(parseFailOn("changed,removed"), diffWith([])).firstTriggered).toBeNull()
  })

  it.each([
    [{ token: "changed", threshold: null }, "--fail-on changed tripped (observed: 1 changed)"],
    [{ token: "removed", threshold: 10 }, "--fail-on removed:>10 tripped (observed: 1 removed)"],
  ] as const)("phrases %j tripping", (clause, line) => {
    const tripped = { clause, observed: 1, symbols: [SYMBOL.id], scope: EVERY_CHANGE }
    const [first] = formatTriggered(tripped).split("\n")
    expect(first).toBe(line)
  })

  it("names the config that holds the clause in place of the flag", () => {
    const tripped = {
      clause: { token: "removed", threshold: 2 },
      observed: 3,
      symbols: [],
      scope: EVERY_CHANGE,
      setBy: "main:aburi.json",
    } as const
    expect(formatTriggered(tripped)).toBe(
      "diff.failOn removed:>2 (main:aburi.json) tripped (observed: 3 removed)",
    )
  })

  it.each<[string, { nonTest: boolean; exported: boolean }, string]>([
    ["outside test code", { nonTest: true, exported: false }, "removed outside test code"],
    [
      "among exported Symbols",
      { nonTest: false, exported: true },
      "removed among exported Symbols",
    ],
    [
      "among exported Symbols outside test code",
      { nonTest: true, exported: true },
      "removed among exported Symbols outside test code",
    ],
  ])("says when it counted %s alone", (_case, scope, counted) => {
    const clause = { token: "removed", threshold: null } as const
    const asked = { ...EVERY_CHANGE, ...scope }
    expect(formatTriggered({ clause, observed: 2, symbols: [], scope: asked })).toBe(
      `--fail-on removed tripped (observed: 2 ${counted})`,
    )
  })

  const ids = (count: number) =>
    Array.from({ length: count }, (_, i) => symbolId(`ts:src/a.ts#f${i}`))
  const named = (count: number) => ids(count).map((id) => `  ${id}`)

  it.each([
    [1, named(1)],
    [10, named(10)],
    [11, [...named(10), "  … and 1 more"]],
    [12, [...named(10), "  … and 2 more"]],
  ])("names the Symbols under the line, ten at most, for %i of them", (count, lines) => {
    const clause = { token: "removed", threshold: null } as const
    const tripped = { clause, observed: count, symbols: ids(count), scope: EVERY_CHANGE }
    expect(formatTriggered(tripped).split("\n")).toEqual([
      `--fail-on removed tripped (observed: ${count} removed)`,
      ...lines,
    ])
  })
})

describe("aburi diff --fail-on", () => {
  const ALPHA = symbolFor("ts:src/a.ts#alpha")
  const BETA = symbolFor("ts:src/b.ts#beta")
  const ALPHA_EDITED = { ...ALPHA, fingerprint: fp("bbb") }
  const BASE = documentWith({ symbols: [ALPHA, BETA] })

  async function diffTo(head: IR, gate: readonly string[], base: IR = BASE) {
    const paths = await writeIRs(workspace.root, base, head)
    const { code, stderr } = await runCliIn(workspace.root, [
      "diff",
      "--base",
      paths.base,
      "--head",
      paths.head,
      ...gate,
    ])
    const lines = stderr.split("\n")
    return {
      code,
      tripped: lines.filter((line) => line.startsWith("--fail-on")),
      named: lines.filter((line) => line.startsWith("  ")),
      noted: lines.filter((line) => line.startsWith("⚠ --fail-on")),
      stderr,
    }
  }

  const CHANGED_TRIPPED = "--fail-on changed tripped (observed: 1 changed)"

  it.each<[string[], ExitCode, string[]]>([
    [["--fail-on", "changed", "--fail-on", "removed"], EXIT.GATE, [CHANGED_TRIPPED]],
    [["--fail-on", "removed", "--fail-on", "changed"], EXIT.GATE, [CHANGED_TRIPPED]],
    [["--fail-on", "changed,removed"], EXIT.GATE, [CHANGED_TRIPPED]],
    [["--fail-on", "removed", "--fail-on", "added"], EXIT.SUCCESS, []],
    [[], EXIT.SUCCESS, []],
  ])(
    "gates on every clause it is given: %j over one changed Symbol exits %i and prints %j",
    async (gate, code, tripped) => {
      const run = await diffTo(documentWith({ symbols: [ALPHA_EDITED, BETA] }), gate)
      expect({ code: run.code, tripped: run.tripped }).toEqual({ code, tripped })
    },
  )

  it.each([
    ["changed", "removed"],
    ["removed", "changed"],
  ])(
    "reads --fail-on %s --fail-on %s in that order, naming the first that trips",
    async (first, second) => {
      const run = await diffTo(documentWith({ symbols: [ALPHA_EDITED] }), [
        "--fail-on",
        first,
        "--fail-on",
        second,
      ])
      expect(run.code).toBe(EXIT.GATE)
      expect(run.tripped).toEqual([`--fail-on ${first} tripped (observed: 1 ${first})`])
    },
  )

  it("names the Symbols that tripped it under the line, on stderr", async () => {
    const run = await diffTo(documentWith({ symbols: [ALPHA] }), ["--fail-on", "removed"])
    expect(run.code).toBe(EXIT.GATE)
    expect(run.stderr).toContain(
      "--fail-on removed tripped (observed: 1 removed)\n  ts:src/b.ts#beta\n",
    )
  })

  describe("under --fail-on-scope", () => {
    const FIXTURE = { ...symbolFor("ts:src/a.test.ts#fixture"), inTestFile: true as const }
    const HELPER = { ...symbolFor("ts:src/b.ts#helper"), visibility: "internal" as const }
    const WITH_FIXTURE = documentWith({ symbols: [ALPHA, BETA, FIXTURE, HELPER] })

    const FIXTURE_GONE = documentWith({ symbols: [ALPHA, BETA, HELPER] })
    const BOTH_GONE = documentWith({ symbols: [ALPHA, HELPER] })
    const FIXTURE_GONE_ALPHA_EDITED = documentWith({ symbols: [ALPHA_EDITED, BETA, HELPER] })
    const HELPER_GONE = documentWith({ symbols: [ALPHA, BETA] })
    const HELPER_AND_BETA_GONE = documentWith({ symbols: [ALPHA] })

    it.each<[string, string, string, IR, ExitCode, string[], string[]]>([
      ["non-test", "removed", "a removed fixture", FIXTURE_GONE, EXIT.SUCCESS, [], []],
      [
        "all",
        "removed",
        "a removed fixture",
        FIXTURE_GONE,
        EXIT.GATE,
        ["--fail-on removed tripped (observed: 1 removed)"],
        ["  ts:src/a.test.ts#fixture"],
      ],
      [
        "non-test",
        "removed",
        "a removed fixture and a removed Symbol beside it",
        BOTH_GONE,
        EXIT.GATE,
        ["--fail-on removed tripped (observed: 1 removed outside test code)"],
        ["  ts:src/b.ts#beta"],
      ],
      [
        "non-test",
        "removed,changed",
        "a removed fixture and a changed Symbol beside it",
        FIXTURE_GONE_ALPHA_EDITED,
        EXIT.GATE,
        ["--fail-on changed tripped (observed: 1 changed outside test code)"],
        ["  ts:src/a.ts#alpha"],
      ],
      [
        "exported",
        "removed",
        "a removed fixture and a removed module-internal helper",
        HELPER_GONE,
        EXIT.GATE,
        ["--fail-on removed tripped (observed: 1 removed among exported Symbols)"],
        ["  ts:src/a.test.ts#fixture"],
      ],
      [
        "non-test,exported",
        "removed",
        "a removed fixture and a removed module-internal helper",
        HELPER_GONE,
        EXIT.SUCCESS,
        [],
        [],
      ],
      [
        "non-test,exported",
        "removed",
        "a removed fixture, helper and exported Symbol",
        HELPER_AND_BETA_GONE,
        EXIT.GATE,
        [
          "--fail-on removed tripped (observed: 1 removed among exported Symbols outside test code)",
        ],
        ["  ts:src/b.ts#beta"],
      ],
    ])(
      "%s, --fail-on %s over %s, exits %i, prints %j and names %j",
      async (scope, spec, _over, head, code, tripped, named) => {
        const run = await diffTo(head, ["--fail-on", spec, "--fail-on-scope", scope], WITH_FIXTURE)
        expect({ code: run.code, tripped: run.tripped, named: run.named }).toEqual({
          code,
          tripped,
          named,
        })
      },
    )

    it("refuses a scope it does not know at exit 2", async () => {
      const { code, stderr } = await runCliIn(workspace.root, [
        "diff",
        "--base",
        "./missing.json",
        "--head",
        "./also.json",
        "--fail-on-scope",
        "tests",
      ])
      expect(code).toBe(EXIT.INPUT_ERROR)
      expect(stderr).toContain(
        "--fail-on-scope must be all, or one or both of non-test | exported, comma-separated",
      )
    })
  })

  const RENAMED_IN = { production: "src/a.ts", test: "src/a.test.ts" }
  const rowsReading = (where: keyof typeof RENAMED_IN, field: string): IRSymbol[] => {
    const file = RENAMED_IN[where]
    const mark = where === "test" ? { inTestFile: true as const } : {}
    const owner: IRSymbol = {
      ...symbolFor(`ts:${file}#Rows`),
      kind: "class",
      fields: [{ name: field, text: `private ${field}: string[] = []` }],
      ...mark,
    }
    const member: IRSymbol = {
      ...symbolFor(`ts:${file}#Rows.count`),
      kind: "method",
      rules: [rule({ type: "guard", condition: `this.${field}.length > 0`, line: 2 })],
      ...mark,
    }
    return [
      owner,
      { ...member, fingerprint: { ...member.fingerprint, logic: logicFingerprint(member) } },
    ]
  }
  const uncountedRename = (id: string) =>
    `⚠ --fail-on logic-changed did not count 1 logic change(s) a rename alone accounts for (logic-changed:renamed counts them): ${id}.`

  const BLIND = {
    base: "⚠ --fail-on counts routes by the endpoints a scan records, and the base IR records none for its 2 framework:acme:route Symbol(s): one the head no longer serves is not counted.",
    head: "⚠ --fail-on counts routes by the endpoints a scan records, and the head IR records none for its 2 framework:acme:route Symbol(s): one the head still serves can be counted as removed.",
  }

  it.each<[keyof typeof RENAMED_IN, string[], ExitCode, string[], string[]]>([
    [
      "production",
      ["logic-changed"],
      EXIT.SUCCESS,
      [],
      [uncountedRename("ts:src/a.ts#Rows.count")],
    ],
    [
      "production",
      ["logic-changed:renamed"],
      EXIT.GATE,
      [
        "--fail-on logic-changed:renamed tripped (observed: 1 logic-changed:renamed)",
        "  ts:src/a.ts#Rows.count",
      ],
      [],
    ],
    ["test", ["logic-changed"], EXIT.SUCCESS, [], [uncountedRename("ts:src/a.test.ts#Rows.count")]],
    ["test", ["logic-changed", "--fail-on-scope", "non-test"], EXIT.SUCCESS, [], []],
  ])(
    "reads a logic change a field's rename in %s code accounts for under --fail-on %j: exit %i",
    async (where, gate, code, tripped, noted) => {
      const run = await diffTo(
        documentWith({ symbols: rowsReading(where, "records") }),
        ["--fail-on", ...gate],
        documentWith({ symbols: rowsReading(where, "rows") }),
      )
      expect({
        code: run.code,
        tripped: [...run.tripped, ...run.named],
        noted: run.noted,
      }).toEqual({ code, tripped, noted })
    },
  )

  it.each<[string, ("base" | "head")[], string[]]>([
    ["route-removed", [], []],
    ["route-removed", ["base"], [BLIND.base]],
    ["route-changed", ["base", "head"], [BLIND.base, BLIND.head]],
    ["removed", ["base", "head"], []],
  ])(
    "says under --fail-on %s that the endpoints of a framework's routes are unread in %j",
    async (clause, unread, noted) => {
      const served = (side: "base" | "head", name: string) => ({
        ...symbolFor(`ts:src/app.ts#${name}`),
        extKind: "framework:acme:route",
        ...(unread.includes(side)
          ? {}
          : { routes: [{ protocol: "http" as const, method: "GET" as const, path: `/${name}` }] }),
      })
      const run = await diffTo(
        documentWith({ symbols: [served("head", "users"), served("head", "orders")] }),
        ["--fail-on", `${clause}:>9`],
        documentWith({ symbols: [served("base", "users"), served("base", "orders")] }),
      )
      expect(run.noted).toEqual(noted)
    },
  )

  const TWIN = {
    fingerprint: fp("twin"),
    rules: [rule({ type: "return", expr: "{ symbols: [] }", line: 2 })],
  }
  const KEPT = { ...symbolFor("ts:src/a.ts#emptyIR"), ...TWIN }
  const DUPLICATES = {
    production: { ...symbolFor("ts:src/b.ts#makeEmptyIR"), ...TWIN },
    test: { ...symbolFor("ts:src/b.test.ts#makeEmptyIR"), ...TWIN, inTestFile: true as const },
  }
  const uncounted = (id: string) =>
    `⚠ --fail-on removed did not count 1 removal(s) of a duplicate whose body a head Symbol holds (removed:duplicate counts them): ${id}.`

  it.each<[keyof typeof DUPLICATES, string[], ExitCode, string[], string[]]>([
    ["production", ["removed"], EXIT.SUCCESS, [], [uncounted("ts:src/b.ts#makeEmptyIR")]],
    [
      "production",
      ["removed:duplicate"],
      EXIT.GATE,
      [
        "--fail-on removed:duplicate tripped (observed: 1 removed:duplicate)",
        "  ts:src/b.ts#makeEmptyIR",
      ],
      [],
    ],
    ["test", ["removed"], EXIT.SUCCESS, [], [uncounted("ts:src/b.test.ts#makeEmptyIR")]],
    ["test", ["removed", "--fail-on-scope", "non-test"], EXIT.SUCCESS, [], []],
  ])(
    "reads a removed duplicate of a head Symbol in %s code under --fail-on %j: exit %i",
    async (where, gate, code, tripped, noted) => {
      const run = await diffTo(
        documentWith({ symbols: [KEPT] }),
        ["--fail-on", ...gate],
        documentWith({ symbols: [KEPT, DUPLICATES[where]] }),
      )
      expect({
        code: run.code,
        tripped: [...run.tripped, ...run.named],
        noted: run.noted,
      }).toEqual({ code, tripped, noted })
    },
  )

  const EMPTY_VALUE =
    '--fail-on value "" is invalid: expected at least one clause; an empty --fail-on value would silently disable the CI gate.'

  it.each([
    [[""], EMPTY_VALUE],
    [["", "changed"], EMPTY_VALUE],
    [["bogus", "changed"], '--fail-on value "bogus" is invalid: unknown token "bogus"'],
    [
      ["removed,", "changed"],
      '--fail-on value "removed," is invalid: clause 2 of 2 is empty; remove the extra comma or write the clause.',
    ],
  ])(
    "refuses the values %j at exit 2, quoting the one at fault, before it reads either IR or removes an earlier report",
    async (values, says) => {
      const earlier = await writeEarlierReports(workspace.root, [DEFAULT_OUTPUT_DIRNAME])
      const { code, stderr } = await runCliIn(workspace.root, [
        "diff",
        "--base",
        "./missing.json",
        "--head",
        "./also.json",
        ...values.flatMap((value) => ["--fail-on", value]),
      ])
      expect(code).toBe(EXIT.INPUT_ERROR)
      expect(stderr).toBe(`${says}\n`)
      expect(await filesUnder(workspace.root)).toEqual(earlier)
    },
  )
})
