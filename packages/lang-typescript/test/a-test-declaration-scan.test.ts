import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { diffOfEdit, diffOfMove, pairingOutcome, scanWithoutWarnings } from "./fixtures/scan"

const workspace = useScratchWorkspace("test-declarations")

const TEST_FILE = "src/parse.test.ts"
const READS_ONE = '  it("reads one", () => { expect(parse("1")).toBe(1) })'
const READS_TWO = '  it("reads two", () => { expect(parse("2")).toBe(2) })'
const PARSE = "export function parse(s: string) { return Number(s) }\n"
const testFile = (...statements: string[]) =>
  ['import { parse } from "./parse"', "", ...statements, ""].join("\n")
const suiteNamed = (title: string, ...tests: string[]) =>
  [`describe("${title}", () => {`, ...tests, "})"].join("\n")
const suiteOf = (...tests: string[]) => testFile(suiteNamed("parse", ...tests))

describe("scan — the tests a file declares", () => {
  it("are test code, and their calls resolve to the code under test", async () => {
    await workspace.writeSource("src/parse.ts", PARSE)
    await workspace.writeSource(TEST_FILE, suiteOf(READS_ONE))

    const ir = await scanWithoutWarnings(workspace.root)

    const tests = ir.symbols.filter((s) => s.source.file === TEST_FILE)
    expect(tests.map((s) => [s.name, s.inTestFile])).toEqual([
      ["describe__parse", true],
      ["describe__parse.test__reads_one", true],
    ])
    expect(tests[1]?.calls.map((c) => [c.target, c.resolved])).toEqual([
      ["expect.toBe", null],
      ["expect", null],
      ["parse", "ts:src/parse.ts#parse"],
    ])
  })
})

describe("diff — the tests a file declares", () => {
  it.each([
    ["an edited assertion", READS_TWO.replace("toBe(2)", "toBe(3)")],
    [
      "an added assertion",
      READS_TWO.replace("toBe(2) })", 'toBe(2); expect(parse("")).toBe(0) })'),
    ],
    ["a skipped test", READS_TWO.replace("it(", "it.skip(")],
  ])("report %s as a change of that test alone", async (_label, edited) => {
    await workspace.writeSource("src/parse.ts", PARSE)

    const diff = await diffOfEdit(
      workspace,
      TEST_FILE,
      suiteOf(READS_ONE, READS_TWO),
      suiteOf(READS_ONE, edited),
    )

    expect(pairingOutcome(diff)).toEqual([
      "changed describe__parse.test__reads_two -> describe__parse.test__reads_two",
    ])
  })

  it("report a removed test as removed, and a renamed one as removed beside the one added", async () => {
    await workspace.writeSource("src/parse.ts", PARSE)

    const removed = await diffOfEdit(
      workspace,
      TEST_FILE,
      suiteOf(READS_ONE, READS_TWO),
      suiteOf(READS_ONE),
    )
    const renamed = await diffOfEdit(
      workspace,
      TEST_FILE,
      suiteOf(READS_ONE, READS_TWO),
      suiteOf(READS_ONE, READS_TWO.replace("reads two", "reads 2")),
    )

    expect(pairingOutcome(removed)).toEqual(["removed describe__parse.test__reads_two"])
    expect(pairingOutcome(renamed)).toEqual([
      "added describe__parse.test__reads_2",
      "removed describe__parse.test__reads_two",
    ])
  })
})

describe("diff — a test file's structure edited", () => {
  it.each([
    [
      "a renamed suite as it and each of its tests removed beside the one added",
      suiteOf(READS_ONE, READS_TWO),
      testFile(suiteNamed("parsing", READS_ONE, READS_TWO)),
      [
        "added describe__parsing",
        "added describe__parsing.test__reads_one",
        "added describe__parsing.test__reads_two",
        "removed describe__parse",
        "removed describe__parse.test__reads_one",
        "removed describe__parse.test__reads_two",
      ],
    ],
    [
      "a test moved to another suite as removed beside the one added",
      testFile(suiteNamed("parse", READS_ONE, READS_TWO), suiteNamed("format")),
      testFile(suiteNamed("parse", READS_ONE), suiteNamed("format", READS_TWO)),
      ["added describe__format.test__reads_two", "removed describe__parse.test__reads_two"],
    ],
    [
      "a test of the same title inserted above another as the first changed and the second added",
      suiteOf(READS_ONE),
      suiteOf(READS_ONE.replace('parse("1")).toBe(1)', 'parse("01")).toBe(1)'), READS_ONE),
      [
        "added describe__parse.test__reads_one__2",
        "changed describe__parse.test__reads_one -> describe__parse.test__reads_one",
      ],
    ],
  ])("report %s", async (_label, before, after, outcome) => {
    await workspace.writeSource("src/parse.ts", PARSE)

    expect(pairingOutcome(await diffOfEdit(workspace, TEST_FILE, before, after))).toEqual(outcome)
  })

  it("report a moved test file as its suite and its tests moved", async () => {
    const diff = await diffOfMove(
      workspace,
      { "src/parse.ts": PARSE, [TEST_FILE]: suiteOf(READS_ONE) },
      {
        "src/parse.ts": PARSE,
        "test/parse.test.ts": suiteOf(READS_ONE).replace("./parse", "../src/parse"),
      },
    )

    expect(pairingOutcome(diff)).toEqual([
      "moved describe__parse -> describe__parse (logic-fingerprint+name-disambiguation)",
      "moved describe__parse.test__reads_one -> describe__parse.test__reads_one (logic-fingerprint+name-disambiguation)",
    ])
  })
})
