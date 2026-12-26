import { makeIR } from "@aburi/test-support"
import type { IR, PartlyReadChange, PartlyReadFile } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { diffOf, withSkipped } from "./helpers"

const BEFORE = "aaaaaaaaaaaa"
const AFTER = "bbbbbbbbbbbb"

function partly(path: string, contentHash: string, errorCount = 1, firstErrorLine = 1) {
  return { path, errorCount, firstErrorLine, contentHash }
}

function reading(...partlyReadFiles: PartlyReadFile[]): IR {
  const ir = makeIR()
  return { ...ir, stats: { ...ir.stats, partlyReadFiles } }
}

function partlyReadIn(
  base: readonly PartlyReadFile[],
  head: readonly PartlyReadFile[],
  renames: readonly [string, string][] = [],
): PartlyReadChange[] {
  return diffOf(reading(...base), reading(...head), { gitRenames: new Map(renames) }).partlyRead
}

describe("a file a parse error kept a side from reading whole", () => {
  it.each<[string, PartlyReadFile[], PartlyReadFile[], Omit<PartlyReadChange, "path">]>([
    [
      "both sides, from different text",
      [partly("a.go", BEFORE, 1, 8)],
      [partly("a.go", AFTER, 2, 9)],
      { base: { errorCount: 1, firstErrorLine: 8 }, head: { errorCount: 2, firstErrorLine: 9 } },
    ],
    [
      "the base alone",
      [partly("a.go", BEFORE, 1, 8)],
      [],
      { base: { errorCount: 1, firstErrorLine: 8 }, head: null },
    ],
    [
      "the head alone",
      [],
      [partly("a.go", AFTER, 2, 9)],
      { base: null, head: { errorCount: 2, firstErrorLine: 9 } },
    ],
  ])("is named with what each side recovered from: %s", (_label, base, head, sides) => {
    expect(partlyReadIn(base, head)).toEqual([{ path: "a.go", ...sides }])
  })

  it("is left out where both sides read the same text, moved or not", () => {
    expect(
      partlyReadIn(
        [partly("a.go", BEFORE), partly("old.go", BEFORE)],
        [partly("a.go", BEFORE), partly("new.go", BEFORE)],
        [["old.go", "new.go"]],
      ),
    ).toEqual([])
  })

  it.each<[string, PartlyReadFile[], PartlyReadFile[], [boolean, boolean]]>([
    ["both sides", [partly("old.go", BEFORE)], [partly("new.go", AFTER)], [true, true]],
    ["the base alone", [partly("old.go", BEFORE)], [], [true, false]],
    ["the head alone", [], [partly("new.go", AFTER)], [false, true]],
  ])("is one entry under both its names when git renamed it: %s", (_label, base, head, sides) => {
    const changes = partlyReadIn(base, head, [["old.go", "new.go"]])

    expect(changes.map(({ path, basePath }) => [path, basePath])).toEqual([["new.go", "old.go"]])
    expect(changes.map((change) => [change.base !== null, change.head !== null])).toEqual([sides])
  })

  it("is one of a list in path order, whatever order the documents hold them in", () => {
    const base = [partly("z.go", BEFORE), partly("a.go", BEFORE)]
    const head = [partly("m.go", AFTER), partly("b.go", AFTER)]

    expect(partlyReadIn(base, head).map((file) => file.path)).toEqual([
      "a.go",
      "b.go",
      "m.go",
      "z.go",
    ])
  })
})

it("names no file when each side read all of its own", () => {
  expect(diffOf(makeIR(), makeIR()).partlyRead).toEqual([])
})

it("names a file the head read in part though the base gave up on it", () => {
  const base = withSkipped(makeIR(), [{ path: "a.go", reason: "parse-failed" }])

  expect(diffOf(base, reading(partly("a.go", AFTER))).partlyRead).toEqual([
    { path: "a.go", base: null, head: { errorCount: 1, firstErrorLine: 1 } },
  ])
})
