import { logicFingerprint, RULE_TEXT_LIMIT } from "@aburi/core"
import { call, effect, makeSymbol, rule, sig } from "@aburi/test-support"
import type { Symbol as IRSymbol, LogicRename } from "@aburi/types"
import { describe, expect, it } from "vitest"
import type { SymbolPair } from "../src"
import { logicRenameExplainer } from "../src/renames/explain"

const FILE = "src/shelter.ts"

function declared(
  qualifiedName: string,
  overrides: Omit<Partial<IRSymbol>, "id" | "name" | "source"> = {},
  file = FILE,
): IRSymbol {
  const member = /[.:]/.test(qualifiedName)
  const made = makeSymbol({
    kind: member ? "method" : "function",
    ...overrides,
    id: `ts:${file}#${qualifiedName}`,
    name: qualifiedName,
  })
  return { ...made, fingerprint: { ...made.fingerprint, logic: logicFingerprint(made) } }
}

function guarded(qualifiedName: string, ...conditions: string[]): IRSymbol {
  return declared(qualifiedName, {
    rules: conditions.map((condition, line) => rule({ type: "guard", condition, line })),
  })
}

const shelter = declared("Shelter", { kind: "class" })

/**
 * What the explainer says of each pair whose logic changed, by the head's name. Symbols of one id
 * pair, and so does each `[base id, head id]` of `renamed`, as the matcher would have paired them.
 */
function explained(
  base: readonly IRSymbol[],
  head: readonly IRSymbol[],
  renamed: ReadonlyArray<readonly [string, string]> = [],
): Record<string, LogicRename[]> {
  const heads = new Map<string, IRSymbol>(head.map((symbol) => [symbol.id, symbol]))
  const partners = new Map(renamed.map(([from, to]) => [`ts:${FILE}#${from}`, `ts:${FILE}#${to}`]))
  const pairs: SymbolPair[] = base.flatMap((symbol) => {
    const partner = heads.get(partners.get(symbol.id) ?? symbol.id)
    return partner === undefined ? [] : [{ base: symbol, head: partner, rationale: "id-match" }]
  })
  const explain = logicRenameExplainer(base, head, pairs)
  return Object.fromEntries(
    pairs
      .filter((pair) => pair.base.fingerprint.logic !== pair.head.fingerprint.logic)
      .map((pair) => [pair.head.name, explain(pair)]),
  )
}

const FIELD_RENAMED: LogicRename = {
  kind: "field",
  from: "Shelter.storedCats",
  to: "Shelter.cats",
}

describe("logicRenameExplainer — a field renamed across a class", () => {
  it("accounts for every member whose rules and effects read the field under its new name", () => {
    const base = [
      shelter,
      declared("Shelter.adopt", {
        rules: [rule({ type: "guard", condition: "this.storedCats.includes(name)" })],
        effects: [effect({ id: "db.write", target: "this.storedCats.save", plugin: "test" })],
        calls: [call({ target: "this.storedCats.push" })],
      }),
      guarded("Shelter.release", "this.storedCats.length === 0"),
    ]
    const head = [
      shelter,
      declared("Shelter.adopt", {
        rules: [rule({ type: "guard", condition: "this.cats.includes(name)" })],
        effects: [effect({ id: "db.write", target: "this.cats.save", plugin: "test" })],
        calls: [call({ target: "this.cats.push" })],
      }),
      guarded("Shelter.release", "this.cats.length === 0"),
    ]

    expect(explained(base, head)).toEqual({
      "Shelter.adopt": [FIELD_RENAMED],
      "Shelter.release": [FIELD_RENAMED],
    })
  })

  it("leaves the static members' this apart from the instance members'", () => {
    const keeper = guarded("Shelter::count", "this.storedCats > 0")
    const base = [shelter, keeper, guarded("Shelter.release", "this.storedCats.length === 0")]
    const head = [shelter, keeper, guarded("Shelter.release", "this.cats.length === 0")]

    expect(explained(base, head)).toEqual({ "Shelter.release": [FIELD_RENAMED] })
  })

  it("leaves a name read in a string as it is", () => {
    const base = [shelter, guarded("Shelter.release", 'this.storedCats.has("storedCats")')]
    const head = [shelter, guarded("Shelter.release", 'this.cats.has("storedCats")')]

    expect(explained(base, head)).toEqual({ "Shelter.release": [FIELD_RENAMED] })
  })

  it("compares a rule cut at the limit as far as both sides show it", () => {
    const tail = (name: string) =>
      `this.${name}.length > 0 && ${"ready && ".repeat(20)}`.slice(0, RULE_TEXT_LIMIT)
    const base = [shelter, guarded("Shelter.release", `${tail("storedCats")}...`)]
    const head = [shelter, guarded("Shelter.release", `${tail("cats")}...`)]

    expect(explained(base, head)).toEqual({ "Shelter.release": [FIELD_RENAMED] })
  })

  it.each([
    [
      "another member still reads the old name",
      shelter,
      [guarded("Shelter.count", "this.storedCats > 0")],
      [guarded("Shelter.count", "this.storedCats > 0")],
    ],
    [
      "another member already read the new name",
      shelter,
      [guarded("Shelter.count", "this.cats > 0")],
      [guarded("Shelter.count", "this.cats > 0")],
    ],
    ["a member Symbol has the new name", shelter, [], [guarded("Shelter.cats", "ready")]],
    [
      "the class's own initializers still read the old name",
      declared("Shelter", { kind: "class", calls: [call({ target: "this.storedCats.at" })] }),
      [],
      [],
    ],
  ])("refuses the rename where %s", (_label, owner, baseExtra, headExtra) => {
    const base = [owner, guarded("Shelter.release", "this.storedCats.length === 0"), ...baseExtra]
    const head = [owner, guarded("Shelter.release", "this.cats.length === 0"), ...headExtra]

    expect(explained(base, head)["Shelter.release"]).toEqual([])
  })

  it.each([
    ["the rule also changed", "this.storedCats.length === 0", "this.cats.length > 0"],
    [
      "the name is read off another object",
      "shelter.storedCats.length === 0",
      "shelter.cats.length === 0",
    ],
    [
      "two fields traded names",
      "this.storedCats.length === this.adopted.length",
      "this.adopted.length === this.storedCats.length",
    ],
  ])("accounts for nothing where %s", (_label, before, after) => {
    const base = [shelter, guarded("Shelter.release", before)]
    const head = [shelter, guarded("Shelter.release", after)]

    expect(explained(base, head)["Shelter.release"]).toEqual([])
  })
})

describe("logicRenameExplainer — a Symbol the matcher paired under another name", () => {
  it("reads a renamed method as a member of this in the class's members", () => {
    const base = [
      shelter,
      guarded("Shelter.adopt", "this.release(name)"),
      guarded("Shelter.release", "ready"),
    ]
    const head = [
      shelter,
      guarded("Shelter.adopt", "this.free(name)"),
      guarded("Shelter.free", "ready"),
    ]

    expect(explained(base, head, [["Shelter.release", "Shelter.free"]])).toEqual({
      "Shelter.adopt": [{ kind: "symbol", from: "Shelter.release", to: "Shelter.free" }],
    })
  })

  it("reads a renamed function by its bare name in its file, with a field renamed beside it", () => {
    const countAll = guarded("countAll", "list.length > 10")
    const countCats = guarded("countCats", "list.length > 10")
    const base = [shelter, countAll, guarded("Shelter.release", "countAll(this.storedCats) > 0")]
    const head = [shelter, countCats, guarded("Shelter.release", "countCats(this.cats) > 0")]

    expect(explained(base, head, [["countAll", "countCats"]])).toEqual({
      "Shelter.release": [FIELD_RENAMED, { kind: "symbol", from: "countAll", to: "countCats" }],
    })
  })

  it.each([
    [
      "with a call resolved to it on both sides",
      true,
      [{ kind: "symbol", from: "countAll", to: "countCats" }],
    ],
    ["with no call resolved to it", false, []],
  ])(
    "reads a renamed function by its bare name in another file %s",
    (_label, resolved, expected) => {
      const callee = {
        base: guarded("countAll", "list.length > 10"),
        head: guarded("countCats", "list.length > 10"),
      }
      const callerOf = (counter: IRSymbol) =>
        declared(
          "release",
          {
            rules: [rule({ type: "guard", condition: `${counter.name}(cats) > 0` })],
            calls: [call({ target: counter.name, resolved: resolved ? counter.id : null })],
          },
          "src/release.ts",
        )
      const caller: SymbolPair = {
        base: callerOf(callee.base),
        head: callerOf(callee.head),
        rationale: "id-match",
      }
      const explain = logicRenameExplainer(
        [callee.base, caller.base],
        [callee.head, caller.head],
        [{ ...callee, rationale: "name-signature" }, caller],
      )

      expect(explain(caller)).toEqual(expected)
    },
  )
})

describe("logicRenameExplainer — a parameter renamed in its Symbol", () => {
  const counted = (name: string, type: string, condition: string) =>
    declared("countCats", {
      signature: sig({ inputs: [{ name, type }] }),
      rules: [rule({ type: "guard", condition })],
    })

  it("reads the parameter by its bare name", () => {
    const base = [counted("list", "string[]", "list.length > MAX")]
    const head = [counted("cats", "string[]", "cats.length > MAX")]

    expect(explained(base, head)).toEqual({
      countCats: [{ kind: "parameter", from: "list", to: "cats" }],
    })
  })

  it.each([
    [
      "its type changed too",
      counted("list", "string[]", "list.length > MAX"),
      counted("cats", "Cat[]", "cats.length > MAX"),
    ],
    [
      "a shorthand property renamed its key",
      counted("list", "string[]", "check({ list })"),
      counted("cats", "string[]", "check({ cats })"),
    ],
    [
      "the base already read the new name",
      counted("list", "string[]", "list.length > cats"),
      counted("cats", "string[]", "cats.length > cats"),
    ],
  ])("accounts for nothing where %s", (_label, base, head) => {
    expect(explained([base], [head])).toEqual({ countCats: [] })
  })
})
