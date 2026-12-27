import { irSchemaViolations, makeIR, makeSymbol, rule, zeroFp } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { makeRule, ruleViolation } from "../src/rule"

const AT = { startPosition: { row: 2 } }

function schemaAccepts(written: unknown): boolean {
  const rules = [written as never]
  const symbol = makeSymbol({ id: "ts:a.ts#f", name: "f", fingerprint: zeroFp(), rules })
  return irSchemaViolations(makeIR({ symbols: [symbol] })).length === 0
}

const WELL_FORMED = [
  makeRule("guard", AT, { condition: "x < 0" }),
  makeRule("switch", AT, { condition: "" }),
  makeRule("case", AT, { condition: "default" }),
  makeRule("match", AT, { condition: "s" }),
  makeRule("throw", AT, { what: "" }),
  makeRule("return", AT, { expr: "a + b" }),
  makeRule("value", AT, { expr: "5000" }),
  makeRule("propagate", AT, { expr: "load(…)?" }),
  makeRule("defer", AT, { expr: "mu.Unlock()" }),
  makeRule("spawn", AT, { expr: "audit(…)" }),
  makeRule("loop", AT, { loopKind: "for", condition: "x in xs" }),
  makeRule("loop", AT, { loopKind: "while" }),
  makeRule("guard", AT, { condition: "!ok", given: ["ok = x < 0"] }),
  makeRule("loop", AT, { loopKind: "while", condition: "ok", given: ["ok = x < 0"] }),
  makeRule("try", AT),
]

describe("makeRule", () => {
  it("writes the rule at its node's line, every payload its type does not take null", () => {
    expect(makeRule("throw", AT, { what: "" })).toEqual(rule({ type: "throw", line: 3, what: "" }))
    expect(makeRule("loop", AT, { loopKind: "while" })).toEqual(
      rule({ type: "loop", line: 3, loopKind: "while" }),
    )
  })

  it("writes only the field its type takes, whatever else a payload held apart holds", () => {
    const payload = { condition: "x", what: "e", expr: "y", loopKind: "for" as const }
    expect(makeRule("guard", AT, payload)).toEqual(rule({ type: "guard", line: 3, condition: "x" }))
    expect(makeRule("loop", AT, payload)).toEqual(
      rule({ type: "loop", line: 3, loopKind: "for", condition: "x" }),
    )
  })

  it("leaves out what a condition was given where that is nothing", () => {
    const written = makeRule("guard", AT, { condition: "x", given: [] })

    expect(written).toEqual(rule({ type: "guard", line: 3, condition: "x" }))
    expect(written).not.toHaveProperty("given")
  })

  it("compiles no rule whose type may take another payload, or whose payload is missing", () => {
    const types = ["throw", "guard"] as const
    for (const type of types) {
      // @ts-expect-error a throw takes a what, so a type that may be one cannot be given a condition
      const written = makeRule(type, AT, { condition: "x" })
      expect(written.condition).toBe(type === "guard" ? "x" : null)
    }
    // @ts-expect-error a throw takes its what as a string
    expect(makeRule("throw", AT, { what: null }).what).toBeNull()
  })

  it.each(WELL_FORMED.map((written) => [written.type, written]))(
    "writes a %s rule the schema accepts",
    (_, written) => {
      expect(schemaAccepts(written)).toBe(true)
      expect(ruleViolation(written)).toBeNull()
    },
  )
})

describe("ruleViolation", () => {
  it.each<[string, unknown, string]>([
    [
      "a throw without what it throws",
      rule({ type: "throw", line: 3 }),
      "a throw rule at line 3 whose what is null, where a string belongs",
    ],
    [
      "a switch without its condition",
      { ...rule({ type: "switch", line: 3 }), condition: undefined },
      "a switch rule at line 3 whose condition is absent, where a string belongs",
    ],
    [
      "a return without its expression",
      rule({ type: "return", line: 3 }),
      "a return rule at line 3 whose expr is null, where a string belongs",
    ],
    [
      "a guard carrying what a throw does",
      rule({ type: "guard", line: 3, condition: "x", what: "e" }),
      'a guard rule at line 3 whose what is "e", where null belongs',
    ],
    [
      "a loop without its kind",
      rule({ type: "loop", line: 3 }),
      'a loop rule at line 3 whose loopKind is null, where "for", "while" or "do" belongs',
    ],
    [
      "a loop whose header is a number",
      rule({ type: "loop", line: 3, loopKind: "for", condition: 7 as never }),
      "a loop rule at line 3 whose condition is 7, where a string or null belongs",
    ],
    [
      "a try carrying a loop's kind",
      rule({ type: "try", line: 3, loopKind: "do" }),
      'a try rule at line 3 whose loopKind is "do", where null belongs',
    ],
    [
      "a key no rule has",
      { ...rule({ type: "try", line: 3 }), column: 4 },
      'a try rule at line 3 with the key "column", which no rule has',
    ],
    [
      "a loop of a kind outside the enum",
      rule({ type: "loop", line: 3, loopKind: "until" as never }),
      'a loop rule at line 3 whose loopKind is "until", where "for", "while" or "do" belongs',
    ],
    [
      "a type outside the enum",
      rule({ type: "raise" as never }),
      'a rule of type "raise", which is no rule type',
    ],
    [
      "a line before the first",
      rule({ type: "try", line: 0 }),
      "a try rule with line 0, where a line number belongs",
    ],
    [
      "a condition given no text",
      rule({ type: "guard", line: 3, condition: "x", given: [] }),
      "a guard rule at line 3 whose given is empty, where a text belongs",
    ],
    [
      "a condition given one text for a list",
      rule({ type: "guard", line: 3, condition: "x", given: "x = 1" as never }),
      'a guard rule at line 3 whose given is "x = 1", where a list of texts belongs',
    ],
    [
      "a condition given an empty text",
      rule({ type: "guard", line: 3, condition: "x", given: ["x = 1", ""] }),
      'a guard rule at line 3 whose given[1] is "", where a text belongs',
    ],
    [
      "a throw given what a condition is",
      rule({ type: "throw", line: 3, what: "E", given: ["x = 1"] }),
      "a throw rule at line 3 with given, and no condition that reads it",
    ],
    [
      "a loop given what its missing header reads",
      rule({ type: "loop", line: 3, loopKind: "for", given: ["x = 1"] }),
      "a loop rule at line 3 with given, and no condition that reads it",
    ],
    ["no object", null, "null where a rule belongs"],
  ])("refuses %s, as the schema does", (_, written, said) => {
    expect(schemaAccepts(written)).toBe(false)
    expect(ruleViolation(written)).toBe(said)
  })
})
