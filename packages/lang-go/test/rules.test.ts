import { noopRegistry } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { go, rulesOf, walkOf } from "./fixtures/go"

type RuleRow = [type: string, text: string | null]

function rows(rules: Awaited<ReturnType<typeof rulesOf>>): RuleRow[] {
  return rules.map((rule) => [
    rule.type === "loop" ? `loop ${rule.loopKind}` : rule.type,
    rule.condition ?? rule.what ?? rule.expr ?? null,
  ])
}

async function rulesIn(...body: string[]): Promise<RuleRow[]> {
  const source = go(
    'import (\n\t"log"\n\tstdlog "log"\n\t"os"\n\t"runtime"\n\t"testing"\n)',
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
        ["switch", ""],
        ["case", "x > 1"],
      ],
    ],
    [
      "a switch on what its initializer assigns",
      ["switch x := f(); x {", "case 1:", "\tgo1()", "}"],
      [
        ["switch", "x := f(); x"],
        ["case", "1"],
      ],
    ],
    [
      "a switch with an initializer and no value",
      ["switch x := f(); {", "case x > 1:", "\tgo1()", "}"],
      [
        ["switch", "x := f()"],
        ["case", "x > 1"],
      ],
    ],
    [
      "a type switch with an initializer",
      ["switch y := g(); w := y.(type) {", "case int:", "\tuse(w)", "}"],
      [
        ["switch", "y := g(); w := y.(type)"],
        ["case", "int"],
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
        ["switch", ""],
        ["case", "n := <-ch"],
        ["case", "ch <- 1"],
        ["case", "default"],
      ],
    ],
    ["a returned expression", ["return x + 1"], [["return", "x + 1"]]],
    ["a deferred call", ["defer t.mu.Unlock()"], [["defer", "t.mu.Unlock()"]]],
    ["a deferred call's arguments, left out", ["defer done(x, 1)"], [["defer", "done(…)"]]],
    [
      "a deferred function literal, without its body, and what its body states",
      ["defer func() {", "	if x > 0 {", "		log.Print(x)", "	}", "}()"],
      [
        ["defer", "func() {…}()"],
        ["branch", "x > 0"],
      ],
    ],
    ["a goroutine", ["go func(n int) {}(x)"], [["spawn", "func(n int) {}(…)"]]],
    [
      "a goroutine of a call's result",
      ["go pool(x).workers[0].run[int](v.(func())())"],
      [["spawn", "pool(…).workers[0].run[int](…)"]],
    ],
    [
      "calls of one argument with type arguments",
      ["go run[int](x)", "go pkg.Run[Event](ch)", "defer t.free[int](func() { t.close() })"],
      [
        ["spawn", "run[int](…)"],
        ["spawn", "pkg.Run[Event](…)"],
        ["defer", "t.free[int](…)"],
      ],
    ],
    ["a returned receive", ["return <-ch"], [["return", "<-ch"]]],
  ])("%s", async (_label, body, expected) => {
    expect(await rulesIn(...body)).toEqual(expected)
  })

  it.each([
    "goto done",
    "runtime.Goexit()",
    'log.Panicf("x")',
    'stdlog.Fatal("x")',
    "t.FailNow()",
    't.Skip("x")',
    "t.SkipNow()",
  ])("states a guard for an if that leaves through %s", async (exit) => {
    expect(await rulesIn("if x == 0 {", `\t${exit}`, "}", "done:")).toEqual([["guard", "x == 0"]])
  })

  it.each([
    ["a switch", ["switch x {", "case 1:", "\tbreak", "}"], ["switch", "x"]],
    ["a select", ["select {", "default:", "\tbreak", "}"], ["switch", ""]],
  ])(
    "states a branch for an if whose break leaves only %s inside it",
    async (_, statement, opened) => {
      const rules = await rulesIn("if x > 0 {", ...statement.map((line) => `\t${line}`), "}")

      expect(rules.slice(0, 2)).toEqual([["branch", "x > 0"], opened])
    },
  )

  it("states a guard for an if that leaves through a call the vocabulary registry marks", async () => {
    const source = go(
      'import "example.com/fail"',
      "func f(x int) int {",
      "\tif x == 0 {",
      "\t\tfail.Abort()",
      "\t}",
      "\treturn x",
      "}",
    )
    const exiting = {
      ...noopRegistry,
      isExitCall: (path: string, member: string) =>
        path === "example.com/fail" && member === "Abort",
    }

    expect(rows((await walkOf(source, "f", exiting)).rules)).toEqual([["guard", "x == 0"]])
    expect(rows(await rulesOf(source, "f"))).toEqual([["branch", "x == 0"]])
  })

  it.each([
    ["a run of spaces", '"a   b"', String.raw`"a \u0020\u0020b"`],
    ["a run of spaces in a raw string", "`a  b`", String.raw`"a \u0020b"`],
    [
      "a run of spaces after a line break it escapes",
      String.raw`"a\n  b"`,
      String.raw`"a\n \u0020b"`,
    ],
    [
      "characters no reader can see",
      String.raw`"\u00A0\u200B\U000E0001\b"`,
      String.raw`"\u00a0\u200b\U000e0001\b"`,
    ],
    ["the lines it is laid out over", "`a\n    b  c\n`", String.raw`"a\n b \u0020c\n"`],
  ])("writes in one spelling %s of a literal", async (_label, literal, spelled) => {
    expect(await rulesIn(`if v == ${literal} {`, "\treturn 1", "}")).toEqual([
      ["guard", `v == ${spelled}`],
    ])
  })

  it.each([
    ["an ideographic space", "'\u3000'", String.raw`'\u3000'`],
    ["a space", "' '", "' '"],
    ["an escaped quote", String.raw`'\''`, String.raw`'\''`],
  ])("writes a rune of %s so that it reads as itself", async (_label, literal, spelled) => {
    expect(await rulesIn(`if v == ${literal} {`, "\treturn 1", "}")).toEqual([
      ["guard", `v == ${spelled}`],
    ])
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
    ["return -x"],
    ["return &items"],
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

  it.each([
    [["\tRead Mode = 1 << iota", "\tWrite", "\tExec"], "Exec", "1 << 2"],
    [["\t_ = iota", "\tKB = 1 << (10 * iota)", "\tMB"], "MB", "1 << (10 * 2)"],
    [["\tA, B = iota, iota * 10", "\tC, D"], "C", "1"],
    [["\tA, B = iota, iota * 10", "\tC, D"], "D", "1 * 10"],
  ])(
    "writes an implicit constant of an iota block with the value it holds: %j's %s",
    async (specs, name, value) => {
      const source = go("const (", ...specs, ")")

      expect(rows(await rulesOf(source, name))).toEqual([["value", value]])
    },
  )
})
