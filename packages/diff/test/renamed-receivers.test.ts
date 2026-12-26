import { call, makeIR, rule, sig, soleChange } from "@aburi/test-support"
import type { ArrayDelta, FieldMember, Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { diffOf, fn, guarded } from "./helpers"

const FILE = "src/shelter.ts"

type Target = string | readonly [target: string, resolved: string]

const callsTo = (targets: readonly Target[]) =>
  targets.map((target, line) =>
    typeof target === "string"
      ? call({ target, line })
      : call({ target: target[0], resolved: target[1], line }),
  )

/** What each side of a delta's calls names. */
function targetsOf(delta: ArrayDelta | undefined) {
  const named = (calls: readonly unknown[] = []) =>
    calls.map((made) => (made as { target: string }).target)
  return {
    removed: named(delta?.removed),
    added: named(delta?.added),
    modified: named(delta?.modified),
  }
}

const NOTHING = { removed: [], added: [], modified: [] }

describe("a call through a parameter that took another name", () => {
  const taking = (
    seed: string,
    names: readonly string[],
    targets: readonly Target[],
    type = "Db",
  ) =>
    fn(FILE, "save", seed, {
      signature: sig({ inputs: names.map((name) => ({ name, type })) }),
      calls: callsTo(targets),
    })
  const callsOf = (base: IRSymbol, head: IRSymbol) =>
    targetsOf(
      soleChange(
        diffOf(makeIR({ symbols: [base] }), makeIR({ symbols: [head] })).symbols,
        "changed",
      ).delta.calls,
    )

  it.each<[string, string[], Target[], string[], Target[]]>([
    ["a parameter", ["conn"], ["conn.execute", "conn.commit"], ["db"], ["db.execute", "db.commit"]],
    [
      "two of them",
      ["req", "res"],
      ["req.header", "res.status"],
      ["request", "response"],
      ["request.header", "response.status"],
    ],
    [
      "one whose call resolves",
      ["repo"],
      [["repo.save", "ts:src/repo.ts#Repo.save"]],
      ["orders"],
      [["orders.save", "ts:src/repo.ts#Repo.save"]],
    ],
  ])("is the same call: %s", (_, names, was, renamed, now) => {
    expect(callsOf(taking("v1", names, was), taking("v2", renamed, now))).toEqual(NOTHING)
  })

  it("is another call where it resolves elsewhere", () => {
    const base = taking("v1", ["repo"], [["repo.save", "ts:src/repo.ts#Repo.save"]])
    const head = taking("v2", ["orders"], [["orders.save", "ts:src/orders.ts#Orders.save"]])
    expect(callsOf(base, head)).toEqual({ ...NOTHING, modified: ["orders.save"] })
  })

  it.each<[string, IRSymbol, IRSymbol, { removed: string[]; added: string[] }]>([
    [
      "the parameter was retyped",
      taking("v1", ["conn"], ["conn.execute"]),
      taking("v2", ["db"], ["db.execute"], "Pool"),
      { removed: ["conn.execute"], added: ["db.execute"] },
    ],
    [
      "a member of the same name was called",
      taking("v1", ["conn"], ["pool.conn.execute"]),
      taking("v2", ["db"], ["pool.db.execute"]),
      { removed: ["pool.conn.execute"], added: ["pool.db.execute"] },
    ],
    [
      "the base called through the new name too",
      taking("v1", ["conn"], ["conn.execute", "db.execute"]),
      taking("v2", ["db"], ["db.execute"]),
      { removed: ["conn.execute"], added: [] },
    ],
  ])("is another call where %s", (_, base, head, expected) => {
    expect(callsOf(base, head)).toEqual({ ...NOTHING, ...expected })
  })
})

describe("a call through a field that took another name", () => {
  const shelter = (field: FieldMember) => ({
    ...fn(FILE, "Shelter", "class"),
    kind: "class" as const,
    fields: [field],
  })
  const add = (seed: string, field: string, targets: readonly string[]) =>
    fn(FILE, "Shelter.add", seed, {
      rules: [rule({ type: "guard", condition: `this.${field}.length > MAX` })],
      calls: callsTo(targets),
    })
  const callsOf = (
    [from, was]: readonly [string, readonly string[]],
    [to, now]: readonly [string, readonly string[]],
  ) => {
    const { symbols } = diffOf(
      makeIR({
        symbols: [shelter({ name: from, text: `${from}: Cat[]` }), add("v1", from, was)],
      }),
      makeIR({ symbols: [shelter({ name: to, text: `${to}: Cat[]` }), add("v2", to, now)] }),
    )
    return targetsOf(soleChange(symbols, "changed").delta.calls)
  }

  it.each([
    ["a field", "storedCats", "cats"],
    ["a private one", "#storedCats", "#cats"],
  ])("is the same call: %s", (_, from, to) => {
    expect(callsOf([from, [`this.${from}.push`]], [to, [`this.${to}.push`]])).toEqual(NOTHING)
  })

  it("leaves what else came and went", () => {
    expect(
      callsOf(
        ["storedCats", ["requireUser", "this.storedCats.push"]],
        ["cats", ["this.cats.push", "audit"]],
      ),
    ).toEqual({ ...NOTHING, removed: ["requireUser"], added: ["audit"] })
  })
})

it("tells a method renamed on `this` from one of its name on another object", () => {
  const service = { ...fn(FILE, "Orders", "class"), kind: "class" as const }
  const method = (name: string) => guarded(FILE, `Orders.${name}`, "find")
  const report = (seed: string, name: string) =>
    fn(FILE, "Orders.report", seed, {
      calls: callsTo([
        [`this.${name}`, `ts:${FILE}#Orders.${name}`],
        [`this.repo.${name}`, `ts:src/repo.ts#Repo.${name}`],
      ]),
    })
  const { symbols } = diffOf(
    makeIR({ symbols: [service, method("findActive"), report("v1", "findActive")] }),
    makeIR({ symbols: [service, method("findAll"), report("v2", "findAll")] }),
  )
  expect(targetsOf(soleChange(symbols, "changed").delta.calls)).toEqual({
    ...NOTHING,
    removed: ["this.repo.findActive"],
    added: ["this.repo.findAll"],
  })
})
