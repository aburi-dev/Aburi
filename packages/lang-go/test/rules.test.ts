import { describe, expect, it } from "vitest"
import { go, rulesOf } from "./fixtures/go"

type RuleRow = [type: string, text: string | null]

function rows(rules: Awaited<ReturnType<typeof rulesOf>>): RuleRow[] {
  return rules.map((rule) => [
    rule.type === "loop" ? `loop ${rule.loopKind}` : rule.type,
    rule.condition ?? rule.what ?? rule.expr ?? null,
  ])
}

async function rulesIn(...body: string[]): Promise<RuleRow[]> {
  const source = go(
    'import (\n\t"log"\n\t"os"\n\t"testing"\n)',
    "func f(x int, items []int, m map[string]int, ch chan int, v any, t *testing.T) int {",
    ...body.map((line) => `\t${line}`),
    "\treturn 0",
    "}",
  )
  return rows(await rulesOf(source, "f"))
}

describe("the rules a body states", () => {
  it.each<[string, string[], RuleRow[]]>([
    [
      "a guard that returns",
      ["if x < 0 {", "\treturn x * -1", "}"],
      [
        ["guard", "x < 0"],
        ["return", "x * -1"],
      ],
    ],
    [
      "a guard with its initializer",
      ['if n, ok := m["a"]; !ok {', "\treturn n", "}"],
      [["guard", 'n, ok := m["a"]; !ok']],
    ],
    [
      "a guard that panics",
      ["if x == 0 {", '\tpanic("zero")', "}"],
      [
        ["guard", "x == 0"],
        ["throw", '"zero"'],
      ],
    ],
    ["a guard that exits the process", ["if x == 0 {", "\tos.Exit(1)", "}"], [["guard", "x == 0"]]],
    ["a guard that logs fatally", ["if x == 0 {", '\tlog.Fatalf("x")', "}"], [["guard", "x == 0"]]],
    ["a guard that fails a test", ["if x == 0 {", '\tt.Fatal("x")', "}"], [["guard", "x == 0"]]],
    [
      "a guard that leaves the loop around it",
      ["for {", "\tif x > 3 {", "\t\tbreak", "\t}", "\tx++", "}"],
      [
        ["loop for", null],
        ["guard", "x > 3"],
      ],
    ],
    [
      "a guard that breaks out of a labelled loop",
      [
        "outer:",
        "for _, i := range items {",
        "\tfor {",
        "\t\tif i > x {",
        "\t\t\tbreak outer",
        "\t\t}",
        "\t}",
        "}",
      ],
      [
        ["loop for", "_, i := range items"],
        ["loop for", null],
        ["guard", "i > x"],
      ],
    ],
    [
      "a branch, its else if and its else",
      ["if x > 1 {", "\tgo1()", "} else if x < 0 {", "\tgo2()", "} else {", "\tgo3()", "}"],
      [
        ["branch", "x > 1"],
        ["branch", "x < 0"],
      ],
    ],
    [
      "a three-clause for loop",
      ["for i := 0; i < x; i++ {", "\tgo1()", "}"],
      [["loop for", "i := 0; i < x; i++"]],
    ],
    [
      "a for loop with parts left out",
      ["for ; x < 3; {", "\tx++", "}"],
      [["loop for", "; x < 3;"]],
    ],
    ["a condition loop", ["for x < 3 {", "\tx++", "}"], [["loop for", "x < 3"]]],
    [
      "a range loop",
      ["for k, v := range m {", "\tuse(k, v)", "}"],
      [["loop for", "k, v := range m"]],
    ],
    [
      "a switch with its cases",
      ["switch x {", "case 1, 2:", "\tgo1()", "default:", "\tgo2()", "}"],
      [
        ["switch", "x"],
        ["case", "1, 2"],
        ["case", "default"],
      ],
    ],
    [
      "a switch without a value",
      ["switch {", "case x > 1:", "\tgo1()", "}"],
      [
        ["switch", null],
        ["case", "x > 1"],
      ],
    ],
    [
      "a type switch",
      ["switch w := v.(type) {", "case int, string:", "\tuse(w)", "case nil:", "}"],
      [
        ["switch", "w := v.(type)"],
        ["case", "int, string"],
        ["case", "nil"],
      ],
    ],
    [
      "a select",
      ["select {", "case n := <-ch:", "\tuse(n)", "case ch <- 1:", "default:", "}"],
      [
        ["switch", null],
        ["case", "n := <-ch"],
        ["case", "ch <- 1"],
        ["case", "default"],
      ],
    ],
    ["a returned expression", ["return x + 1"], [["return", "x + 1"]]],
  ])("%s", async (_label, body, expected) => {
    expect(await rulesIn(...body)).toEqual(expected)
  })

  it("states a branch for an if whose return sits in a function literal it only builds", async () => {
    expect(
      await rulesIn("if x > 0 {", "\tlater := func() int { return 1 }", "\t_ = later", "}"),
    ).toEqual([["branch", "x > 0"]])
  })

  it("states a branch for an if whose break leaves only a loop inside it", async () => {
    expect(await rulesIn("if x > 0 {", "\tfor {", "\t\tbreak", "\t}", "}")).toEqual([
      ["branch", "x > 0"],
      ["loop for", null],
    ])
  })

  it.each([
    ["return go1(x)"],
    ["return x"],
    ["return x, nil"],
    ["return items[0]"],
    ["return m.Len"],
  ])("states nothing for %s", async (statement) => {
    expect(await rulesIn(statement)).toEqual([])
  })

  it("reads a panic that a local named panic shadows as a call", async () => {
    const rules = await rulesIn("panic := func(any) {}", "if x > 0 {", "\tpanic(1)", "}")

    expect(rules).toEqual([["branch", "x > 0"]])
  })
})

describe("the rules a declaration without a body states", () => {
  it("is the value a package-level variable or constant holds", async () => {
    const source = go("var Limit = 10 * 2", "const Name = `a`")

    expect(rows(await rulesOf(source, "Limit"))).toEqual([["value", "10 * 2"]])
    expect(rows(await rulesOf(source, "Name"))).toEqual([["value", '"a"']])
  })

  it("writes each implicit constant of an iota block with the value it holds", async () => {
    const source = go("const (", "\tRead Mode = 1 << iota", "\tWrite", "\tExec", ")")

    expect(rows(await rulesOf(source, "Exec"))).toEqual([["value", "1 << 2"]])
  })
})
