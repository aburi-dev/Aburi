import { describe, expect, it } from "vitest"
import { callsOf, GRAMMARS, idsOf, normalizedOf, symbolOf } from "./fixtures/ctx"

const FILE = "src/parse.test.ts"
const MODULE = `ts:${FILE}#<module>`
const idOf = (qname: string) => `ts:${FILE}#${qname}`
const lines = (...statements: string[]) => `${statements.join("\n")}\n`

describe.each(GRAMMARS)("a statement in %s that declares a test", (file) => {
  const idIn = (qname: string) => `ts:${file}#${qname}`
  const SUITE = lines(
    'import { describe, it, expect } from "vitest"',
    "",
    'describe("parse", () => {',
    '  it("reads a number", () => { expect(parse("1")).toBe(1) })',
    '  describe("with a sign", () => {',
    '    it("reads a negative number", () => { expect(parse("-1")).toBe(-1) })',
    "  })",
    "})",
  )

  it("is a call Symbol named by its title, under the suites it is declared in", async () => {
    expect(await idsOf(SUITE, file)).toEqual([
      idIn("describe__parse"),
      idIn("describe__parse.describe__with_a_sign"),
      idIn("describe__parse.describe__with_a_sign.test__reads_a_negative_number"),
      idIn("describe__parse.test__reads_a_number"),
    ])
    expect(await symbolOf(SUITE, idIn("describe__parse.test__reads_a_number"), file)).toMatchObject(
      {
        kind: "call",
        extKind: null,
        visibility: "internal",
        decorators: [],
        signature: null,
        derivedBy: ["test-case:it"],
        source: { file, startLine: 4, endLine: 4 },
      },
    )
    expect(await symbolOf(SUITE, idIn("describe__parse"), file)).toMatchObject({
      kind: "call",
      derivedBy: ["test-suite:describe"],
      source: { file, startLine: 3, endLine: 8 },
    })
  })

  it("runs what its own statements and the function it is handed run", async () => {
    const source = lines(
      'describe("s", () => {',
      "  beforeEach(() => { reset() })",
      '  it("t", async () => { await run() })',
      "})",
    )

    expect(await callsOf(source, idIn("describe__s"), file)).toEqual(["beforeEach", "reset"])
    expect(await callsOf(source, idIn("describe__s.test__t"), file)).toEqual(["run"])
  })
})

describe("a statement that declares a test", () => {
  it.each([
    ['it("t", () => {})', "test__t", "test-case:it"],
    ['test("t", () => {})', "test__t", "test-case:test"],
    ['specify("t", () => {})', "test__t", "test-case:specify"],
    ['xit("t", () => {})', "test__t", "test-case:xit"],
    ['fit("t", () => {})', "test__t", "test-case:fit"],
    ['xtest("t", () => {})', "test__t", "test-case:xtest"],
    ['xspecify("t", () => {})', "test__t", "test-case:xspecify"],
    ['it.only("t", () => {})', "test__t", "test-case:it"],
    ['it.skip("t", () => {})', "test__t", "test-case:it"],
    ['it.todo("t")', "test__t", "test-case:it"],
    ['test.concurrent.only("t", () => {})', "test__t", "test-case:test"],
    ['test.fails("t", () => {})', "test__t", "test-case:test"],
    ['test.failing("t", () => {})', "test__t", "test-case:test"],
    ['test.fixme("t", () => {})', "test__t", "test-case:test"],
    ['test.fail("t", () => {})', "test__t", "test-case:test"],
    ['test.serial("t", () => {})', "test__t", "test-case:test"],
    ['it.each([[1, 2]])("t", (a, b) => {})', "test__t", "test-case:it"],
    ['it.each`a | b`("t", ({ a, b }) => {})', "test__t", "test-case:it"],
    ['test.for([1])("t", (n) => {})', "test__t", "test-case:test"],
    ['test.skipIf(ci)("t", () => {})', "test__t", "test-case:test"],
    ['test.runIf(ci)("t", () => {})', "test__t", "test-case:test"],
    ['it.concurrent.each([1])("t", (n) => {})', "test__t", "test-case:it"],
    ['await test("t", async () => {})', "test__t", "test-case:test"],
    ['(it as any)("t", () => {})', "test__t", "test-case:it"],
    ['Deno.test("t", () => {})', "test__t", "test-case:Deno.test"],
    ['Deno.test.ignore("t", () => {})', "test__t", "test-case:Deno.test"],
    ['Deno.test({ name: "t", fn() {} })', "test__t", "test-case:Deno.test"],
    ['Deno.test({ "name": "t", permissions: {} }, () => {})', "test__t", "test-case:Deno.test"],
    ["Deno.test({ permissions: {} }, function t() {})", "test__t", "test-case:Deno.test"],
    ["Deno.test(function t() {})", "test__t", "test-case:Deno.test"],
    ['Deno.test("t", { permissions: {} }, () => {})', "test__t", "test-case:Deno.test"],
    ['Deno.bench("t", () => {})', "bench__t", "test-case:Deno.bench"],
    ['Deno.bench.only({ name: "t", fn: () => {} })', "bench__t", "test-case:Deno.bench"],
    ['test.if(ci)("t", () => {})', "test__t", "test-case:test"],
    ['test.todoIf(ci)("t", () => {})', "test__t", "test-case:test"],
    ['test.skipIf(ci).failing("t", () => {})', "test__t", "test-case:test"],
    ["it(UserService.name, waitForAsync(() => {}))", "test__UserService", "test-case:it"],
    ['bench("t", () => {})', "bench__t", "test-case:bench"],
    ['describe("t", () => {})', "describe__t", "test-suite:describe"],
    ['suite("t", () => {})', "describe__t", "test-suite:suite"],
    ['context("t", () => {})', "describe__t", "test-suite:context"],
    ['xdescribe("t", () => {})', "describe__t", "test-suite:xdescribe"],
    ['fdescribe("t", () => {})', "describe__t", "test-suite:fdescribe"],
    ['xcontext("t", () => {})', "describe__t", "test-suite:xcontext"],
    ['describe.skip("t", () => {})', "describe__t", "test-suite:describe"],
    ['describe.shuffle("t", () => {})', "describe__t", "test-suite:describe"],
    ['describe.each([1])("t", (n) => {})', "describe__t", "test-suite:describe"],
    ['describe.if(ci)("t", () => {})', "describe__t", "test-suite:describe"],
    ['test.describe("t", () => {})', "describe__t", "test-suite:test"],
    ['test.describe.serial.only("t", () => {})', "describe__t", "test-suite:test"],
    ['test.describe.parallel("t", () => {})', "describe__t", "test-suite:test"],
  ])("`%s` is `%s`, with `%s`", async (source, qname, derivedBy) => {
    const symbol = await symbolOf(lines(source), idOf(qname), FILE)

    expect(symbol.derivedBy).toEqual([derivedBy])
    expect(await idsOf(lines(source), FILE)).toEqual([idOf(qname)])
  })

  it.each([
    ['"reads a number"', "reads_a_number"],
    ["'reads a number'", "reads_a_number"],
    ["`reads a number`", "reads_a_number"],
    ['"  reads: a number!  "', "reads_a_number"],
    ['"snake_case and__double"', "snake_case_and_double"],
    ['"_leading and trailing_"', "leading_and_trailing"],
    ['"adds %i + %i"', "adds_i_i"],
    ['"$transaction rolls back"', "$transaction_rolls_back"],
    ['"数値を読む"', "数値を読む"],
    [`"cafe${"́"}"`, "café"],
    ["parse", "parse"],
    ["UserService.name", "UserService"],
  ])("takes the title %s as `%s`", async (title, slug) => {
    expect(await idsOf(lines(`it(${title}, () => {})`), FILE)).toEqual([idOf(`test__${slug}`)])
  })

  it.each([
    ["a title with a substitution", `it(\`handles \${kind}\`, () => { run() })`],
    ["a title read off a value", "it(cases[0].title, () => { run() })"],
    ["a title of no characters a name holds", 'it("→ …", () => { run() })'],
    ["an empty title", 'it("", () => { run() })'],
    ["no title", "it(() => { run() })"],
    ["a callee through an index", 'it["skip"]("t", () => { run() })'],
    ["a callee through optional chaining", 'it?.skip("t", () => { run() })'],
    ["a call through optional chaining", 'it?.("t", () => { run() })'],
    ["a table call through optional chaining", 'it.each?.([1])("t", () => { run() })'],
    ["a condition where a name title would be", 'test.skip(isMobile, "reason"); run()'],
    ["a name handed nothing to run", "fit(model); run()"],
    ["a title from options outside Deno", 'it({ name: "t" }, () => { run() })'],
    ["a Deno test named by nothing", "Deno.test({ permissions: {} }, () => { run() })"],
    ["a member outside the list", 'test.step("t", () => { run() })'],
    ["a suite's configuration", 'test.describe.configure({ mode: "serial" }); run()'],
    ["a table without its test", "it.each([1, 2]); run()"],
    ["a table member that is not called", 'it.each("t", () => { run() })'],
    ["a call of a test", 'it("t", () => {})(); run()'],
    ["a name of no runner", 'check("t", () => { run() })'],
    ["a test inside a condition", 'if (ci) it("t", () => { run() })'],
    ["a test inside a loop", 'for (const n of ns) it("t", () => { run() })'],
    ["a test inside a namespace", 'namespace N { it("t", () => { run() }) }'],
  ])("leaves %s to `<module>`", async (_label, source) => {
    const ids = await idsOf(lines(source), FILE)

    expect(ids.filter((id) => id !== idOf("N"))).toEqual([MODULE])
    expect(await callsOf(lines(source), MODULE, FILE)).toContain("run")
  })

  it("is told apart from a test of the same title in its suite by its place among them", async () => {
    const source = lines(
      'describe("s", () => {',
      '  it("same", () => {})',
      '  it("same", () => {})',
      '  it("same", () => {})',
      '  it("a b", () => {})',
      '  it("a_b", () => {})',
      '  describe("same", () => { it("same", () => {}) })',
      "})",
      'describe("s", () => { it("same", () => {}) })',
    )

    expect(await idsOf(source, FILE)).toEqual([
      idOf("describe__s"),
      idOf("describe__s.describe__same"),
      idOf("describe__s.describe__same.test__same"),
      idOf("describe__s.test__a_b"),
      idOf("describe__s.test__a_b__2"),
      idOf("describe__s.test__same"),
      idOf("describe__s.test__same__2"),
      idOf("describe__s.test__same__3"),
      idOf("describe__s__2"),
      idOf("describe__s__2.test__same"),
    ])
  })

  it("never shares an id with a registration, whatever its title", async () => {
    const source = lines(
      "test.use({ a: 1 })",
      "test.use({ b: 2 })",
      'test("use", () => {})',
      'test("use", () => {})',
      'test("use d0", () => {})',
      'test("d0", () => {})',
    )

    expect(await idsOf(source, FILE)).toEqual([
      idOf("test__d0"),
      idOf("test__use"),
      idOf("test__use__2"),
      idOf("test__use__d0"),
      idOf("test__use__d1"),
      idOf("test__use_d0"),
    ])
  })
})

describe("what a test, a suite and the module around them run", () => {
  const SUITE = lines(
    'import { parse } from "./parse"',
    "",
    'vi.mock("./db")',
    'describe("parse", () => {',
    "  const input = makeInput()",
    "  beforeEach(() => { reset() })",
    '  it("reads", async () => { expect(parse(input)).toBe(1) })',
    '  it.todo("reads a sign")',
    '  it("reads a fixture", checkFixture)',
    '  it.each(table(input))("reads %s", (row) => { verify(row) })',
    '  describe.skipIf(isCi())("on a terminal", () => { it("reads a key", () => { key() }) })',
    "})",
  )

  it.each([
    ["`<module>`, which keeps what declares no test", "<module>", ["vi.mock"]],
    [
      "a suite, which runs the statements that declare no test",
      "describe__parse",
      ["makeInput", "beforeEach", "reset"],
    ],
    [
      "a test, which runs the function it is handed",
      "describe__parse.test__reads",
      ["expect.toBe", "expect", "parse"],
    ],
    ["a test handed no function, which runs nothing", "describe__parse.test__reads_a_sign", []],
    ["a test handed a name, which runs nothing", "describe__parse.test__reads_a_fixture", []],
    [
      "a test of a table, which runs what computes the table and its function",
      "describe__parse.test__reads_s",
      ["table", "verify"],
    ],
    [
      "a suite of a condition, which runs what computes the condition",
      "describe__parse.describe__on_a_terminal",
      ["isCi"],
    ],
  ])("are each what they hold: %s", async (_label, qname, calls) => {
    expect(await callsOf(SUITE, idOf(qname), FILE)).toEqual(calls)
  })

  it.each([
    [
      "a test, which runs the function a wrapper is handed",
      'it("t", fakeAsync(() => { run() }))',
      "test__t",
      ["fakeAsync", "run"],
    ],
    [
      "a test, which runs what computes its options",
      'test("t", { skip: isWindows() }, () => { body() })',
      "test__t",
      ["isWindows", "body"],
    ],
    [
      "a test handed what a call gives back, which runs that call",
      'it("case a", runScenario("a"))',
      "test__case_a",
      ["runScenario"],
    ],
    [
      "a suite handed a wrapped function, which runs it whole, the tests in it included",
      'describe("s", withDb(() => { it("t", () => { run() }) }))',
      "describe__s",
      ["withDb", "it", "run"],
    ],
    [
      "a Deno test, which runs the function of its options",
      'Deno.test({ name: "t", fn() { run() } })',
      "test__t",
      ["run"],
    ],
  ])("are each what they hold: %s", async (_label, source, qname, calls) => {
    expect(await idsOf(lines(source), FILE)).toEqual([idOf(qname)])
    expect(await callsOf(lines(source), idOf(qname), FILE)).toEqual(calls)
  })

  it("leave a suite that declares nothing but tests with no body", async () => {
    const symbol = await symbolOf(
      lines('describe("s", () => { it("t", () => { run() }) })'),
      idOf("describe__s"),
      FILE,
    )

    expect(symbol.bodyNode).toBeNull()
    expect(symbol.mergedDeclarations).toBeUndefined()
  })

  it("read a suite written as a concise arrow, whose one test is its whole body", async () => {
    const source = lines('describe("s", () => it("t", () => { run() }))')

    expect(await idsOf(source, FILE)).toEqual([idOf("describe__s"), idOf("describe__s.test__t")])
    expect(await callsOf(source, idOf("describe__s.test__t"), FILE)).toEqual(["run"])
    expect(await callsOf(source, idOf("describe__s"), FILE)).toEqual([])
  })
})

describe("a test's normalized string", () => {
  const suite = (...tests: string[]) =>
    lines('describe("s", () => {', "  beforeEach(() => { reset() })", ...tests, "})")
  const SUITE = idOf("describe__s")
  const TEST = idOf("describe__s.test__t")

  it("leaves the suite's tests to their own Symbols", async () => {
    const before = suite('  it("t", () => { expect(a).toBe(1) })')
    const after = suite('  it("t", () => { expect(a).toBe(2) })', '  it("u", () => {})')

    expect(await normalizedOf(after, SUITE, FILE)).toBe(await normalizedOf(before, SUITE, FILE))
    expect(await normalizedOf(after, TEST, FILE)).not.toBe(await normalizedOf(before, TEST, FILE))
  })

  it.each([
    [
      "a hook of a nested suite",
      'describe("s", () => { describe("inner", () => { beforeEach(() => { a() }) }) })',
      idOf("describe__s.describe__inner"),
    ],
    [
      "a test that is a concise arrow suite's whole body",
      'describe("s", () => it("t", () => { a() }))',
      TEST,
    ],
    [
      "an awaited test of an async suite",
      'describe("s", async () => { await it("t", async () => { a() }) })',
      TEST,
    ],
  ])("leaves the outer suite as it was for an edit to %s", async (_label, before, moved) => {
    const after = before.replace("a()", "b()")

    expect(await normalizedOf(lines(after), SUITE, FILE)).toBe(
      await normalizedOf(lines(before), SUITE, FILE),
    )
    expect(await normalizedOf(lines(after), moved, FILE)).not.toBe(
      await normalizedOf(lines(before), moved, FILE),
    )
  })

  it.each([
    [
      "a skipped suite",
      suite('  it("t", () => {})'),
      suite('  it("t", () => {})').replace("describe(", "describe.skip("),
      SUITE,
    ],
    [
      "an edited hook",
      suite('  it("t", () => {})'),
      suite('  it("t", () => {})').replace("reset()", "seed()"),
      SUITE,
    ],
    ["a skipped test", suite('  it("t", () => {})'), suite('  it.skip("t", () => {})'), TEST],
    [
      "a row added to a test's table",
      suite('  it.each([1])("t", () => {})'),
      suite('  it.each([1, 2])("t", () => {})'),
      TEST,
    ],
  ])("moves for %s", async (_label, before, after, id) => {
    expect(await normalizedOf(after, id, FILE)).not.toBe(await normalizedOf(before, id, FILE))
  })
})
