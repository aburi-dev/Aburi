import { describe, expect, it } from "vitest"
import { callsOf, idsOf, normalizedOf, symbolOf } from "./fixtures/ctx"

const FILE = "src/parse.test.ts"
const MODULE = `ts:${FILE}#<module>`
const idOf = (qname: string) => `ts:${FILE}#${qname}`
const lines = (...statements: string[]) => `${statements.join("\n")}\n`

describe("a statement that declares a test", () => {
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
    expect(await idsOf(SUITE, FILE)).toEqual([
      idOf("describe__parse"),
      idOf("describe__parse.describe__with_a_sign"),
      idOf("describe__parse.describe__with_a_sign.test__reads_a_negative_number"),
      idOf("describe__parse.test__reads_a_number"),
    ])
    expect(await symbolOf(SUITE, idOf("describe__parse.test__reads_a_number"), FILE)).toMatchObject(
      {
        kind: "call",
        extKind: null,
        visibility: "internal",
        decorators: [],
        signature: null,
        derivedBy: ["test-case:it"],
        source: { file: FILE, startLine: 4, endLine: 4 },
      },
    )
    expect(await symbolOf(SUITE, idOf("describe__parse"), FILE)).toMatchObject({
      kind: "call",
      derivedBy: ["test-suite:describe"],
      source: { file: FILE, startLine: 3, endLine: 8 },
    })
  })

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
    ["a skipped suite", suite('  it("t", () => {})').replace("describe(", "describe.skip("), SUITE],
    ["an edited hook", suite('  it("t", () => {})').replace("reset()", "seed()"), SUITE],
    ["a skipped test", suite('  it.skip("t", () => {})'), TEST],
    ["a test of a table", suite('  it.each([1])("t", () => {})'), TEST],
  ])("moves for %s", async (_label, edited, id) => {
    const unedited = suite('  it("t", () => {})')

    expect(await normalizedOf(edited, id, FILE)).not.toBe(await normalizedOf(unedited, id, FILE))
  })
})
