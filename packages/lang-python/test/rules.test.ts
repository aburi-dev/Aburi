import { describe, expect, it } from "vitest"
import { py, rulesOf } from "./fixtures/python"

type RuleRow = [type: string, text: string | null]

async function rulesIn(...body: string[]): Promise<RuleRow[]> {
  const rules = await rulesOf(py("def f(x, items):", ...body.map((line) => `    ${line}`)), "f")
  return rules.map((rule) => [
    rule.type === "loop" ? `loop ${rule.loopKind}` : rule.type,
    rule.condition ?? rule.what ?? rule.expr ?? null,
  ])
}

describe("the rules a body states", () => {
  it.each<[string, string[], RuleRow[]]>([
    [
      "a guard that raises",
      ["if not x:", "    raise ValueError('x')", "return 1"],
      [
        ["guard", "not x"],
        ["throw", 'ValueError("x")'],
      ],
    ],
    ["a guard that returns", ["if x is None:", "    return", "go()"], [["guard", "x is None"]]],
    [
      "a guard that exits the process",
      ["import sys", "if x:", "    sys.exit(1)", "go()"],
      [["guard", "x"]],
    ],
    ["a branch", ["if x:", "    go()", "else:", "    stop()"], [["branch", "x"]]],
    [
      "a branch and its elif",
      ["if x > 1:", "    go()", "elif x < 0:", "    stop()"],
      [
        ["branch", "x > 1"],
        ["branch", "x < 0"],
      ],
    ],
    [
      "a raise with its cause left out",
      ["raise KeyError(x) from None"],
      [["throw", "KeyError(x)"]],
    ],
    ["a bare re-raise", ["try:", "    go()", "except Exception:", "    raise"], [["try", null]]],
    ["a for loop", ["for item in items:", "    go(item)"], [["loop for", "item in items"]]],
    ["a while loop", ["while x:", "    x = go()"], [["loop while", "x"]]],
    [
      "a match with its cases",
      ["match x:", "    case 1 | 2:", "        go()", "    case str() if x:", "        stop()"],
      [
        ["match", "x"],
        ["case", "1 | 2"],
        ["case", "str() if x"],
      ],
    ],
    ["an assert", ["assert x > 0, 'positive'"], [["guard", "assert x > 0"]]],
    ["a returned expression", ["return x + 1"], [["return", "x + 1"]]],
  ])("%s", async (_label, body, expected) => {
    expect(await rulesIn(...body)).toEqual(expected)
  })

  it("states nothing for a guard whose raise sits in a function it only defines", async () => {
    const rules = await rulesIn("if x:", "    def later():", "        raise ValueError()", "go()")

    expect(rules[0]).toEqual(["branch", "x"])
  })

  it("prefixes an async for loop's header", async () => {
    const rules = await rulesOf(
      py("async def f(stream):", "    async for chunk in stream:", "        go(chunk)"),
      "f",
    )

    expect(rules.map((rule) => rule.condition)).toEqual(["async chunk in stream"])
  })

  it("leaves a returned call to the calls the body records", async () => {
    expect(await rulesIn("return go(x)")).toEqual([])
  })
})

describe("the rules a declaration without a body states", () => {
  it("is the value a module variable holds", async () => {
    const rules = await rulesOf(py("LIMIT = 10 * 2"), "LIMIT")

    expect(rules.map((rule) => [rule.type, rule.expr])).toEqual([["value", "10 * 2"]])
  })

  it("is each value an enum declares", async () => {
    const rules = await rulesOf(
      py("from enum import Enum", "class Color(Enum):", "    RED = 1", "    BLUE = 2"),
      "Color",
    )

    expect(rules.map((rule) => rule.expr)).toEqual(["RED = 1", "BLUE = 2"])
  })
})
