import { makeDiff, makeIR, sectionOf } from "@aburi/test-support"
import type { IR, PartlyReadChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectDiff, projectWorkspace, type SourceUrl } from "../src"

const sourceUrl: SourceUrl = ({ revision, file, line }) =>
  `https://example.test/${revision}/${file}#L${line}`

const once = (firstErrorLine: number) => ({ errorCount: 1, firstErrorLine })

describe("projectDiff — the Partly read section", () => {
  const section = (files: PartlyReadChange[], options = {}) =>
    sectionOf(projectDiff(makeDiff({ partlyRead: files }), options), "## 🧩 Partly read")

  it.each<[string, PartlyReadChange, string]>([
    [
      "the side that could not read a file whole",
      { path: "store/a.go", base: null, head: once(8) },
      "- `store/a.go` — 1 parse error at L8",
    ],
    [
      "the base, where the head reads the file whole",
      { path: "store/a.go", base: once(8), head: null },
      "- `store/a.go` — 1 parse error at base L8",
    ],
    [
      "both, each with its own errors",
      { path: "store/a.go", base: once(8), head: { errorCount: 3, firstErrorLine: 5 } },
      "- `store/a.go` — 1 parse error at base L8; 3 parse errors, the first at L5",
    ],
    [
      "a renamed file by both its paths",
      { path: "store/b.go", basePath: "store/a.go", base: once(8), head: null },
      "- `store/b.go` (renamed from `store/a.go`) — 1 parse error at base L8",
    ],
    [
      "why a side skipped the file",
      { path: "store/a.go", base: { skipReason: "parse-timeout" }, head: once(5) },
      "- `store/a.go` — parse-timeout at base; 1 parse error at L5",
    ],
  ])("names %s", (_, file, row) => {
    expect(section([file])).toEqual([
      "## 🧩 Partly read",
      "",
      "The parser could not read all of these files, and nothing shows that they are the same in both revisions, so a change in them can be missing from this report.",
      "",
      row,
      "",
    ])
  })

  it("links each error's line to the file as its own revision names it", () => {
    const file = { path: "b.go", basePath: "a.go", base: once(8), head: once(5) }

    expect(section([file], { sourceUrl })).toContain(
      "- `b.go` (renamed from `a.go`) — 1 parse error at [base L8](https://example.test/base/a.go#L8); 1 parse error at [L5](https://example.test/head/b.go#L5)",
    )
  })

  it("is left out when every changed file was read whole, or the diff predates the field", () => {
    expect(projectDiff(makeDiff({ partlyRead: [] }))).not.toContain("Partly read")
    expect(projectDiff(makeDiff())).not.toContain("Partly read")
  })
})

describe("projectWorkspace — the files read in part", () => {
  const irWith = (partlyReadFiles?: IR["stats"]["partlyReadFiles"]): IR => {
    const ir = makeIR()
    return partlyReadFiles === undefined ? ir : { ...ir, stats: { ...ir.stats, partlyReadFiles } }
  }

  it("names each with its errors, under how many there are", () => {
    const md = projectWorkspace(
      irWith([
        { path: "a.go", errorCount: 1, firstErrorLine: 8, contentHash: "aaaaaaaaaaaa" },
        { path: "b.go", errorCount: 4, firstErrorLine: 2, contentHash: "bbbbbbbbbbbb" },
      ]),
    )

    expect(sectionOf(md, "## Files read in part")).toEqual([
      "## Files read in part",
      "",
      "The parser could not read all of 2 file(s), so a Symbol of theirs can be missing or cut short.",
      "",
      "- `a.go` — 1 parse error at L8",
      "- `b.go` — 4 parse errors, the first at L2",
      "",
    ])
  })

  it("is left out when every file was read whole", () => {
    expect(projectWorkspace(irWith())).not.toContain("Files read in part")
  })
})
