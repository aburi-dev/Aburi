import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { changedSymbols, diffOfEdit, pairingOutcome, scanWithoutWarnings } from "./fixtures/scan"

const workspace = useScratchWorkspace("test-declarations")

const TEST_FILE = "src/parse.test.ts"
const READS_ONE = '  it("reads one", () => { expect(parse("1")).toBe(1) })'
const READS_TWO = '  it("reads two", () => { expect(parse("2")).toBe(2) })'
const suiteOf = (...tests: string[]) =>
  ['import { parse } from "./parse"', "", 'describe("parse", () => {', ...tests, "})", ""].join(
    "\n",
  )

describe("scan — the tests a file declares", () => {
  it("are test code, and their calls resolve to the code under test", async () => {
    await workspace.writeSource(
      "src/parse.ts",
      "export function parse(s: string) { return Number(s) }\n",
    )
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
    await workspace.writeSource(
      "src/parse.ts",
      "export function parse(s: string) { return Number(s) }\n",
    )

    const diff = await diffOfEdit(
      workspace,
      TEST_FILE,
      suiteOf(READS_ONE, READS_TWO),
      suiteOf(READS_ONE, edited),
    )

    expect(changedSymbols(diff).map((c) => c.name)).toEqual(["describe__parse.test__reads_two"])
  })

  it("report a removed test as removed, and a renamed one as removed beside the one added", async () => {
    await workspace.writeSource(
      "src/parse.ts",
      "export function parse(s: string) { return Number(s) }\n",
    )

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
