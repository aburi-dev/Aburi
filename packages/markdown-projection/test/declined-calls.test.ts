import { added, makeDiff, makeSymbol, sectionOf, symbolId } from "@aburi/test-support"
import type { DeclinedCallChange, DeclinedCallsDelta, SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { type ProjectDiffOptions, projectDiff } from "../src"

const HEADING = "## 🕳 Calls left unclassified"

const declined = (
  name: string,
  target: string,
  line: number,
  among: Pick<DeclinedCallChange, "amongLines"> = {},
): DeclinedCallChange => ({
  call: {
    symbolId: symbolId(`ts:src/reports.ts#${name}`),
    target,
    line,
    plugin: "effects-drizzle",
    reason: "effects-plugin:drizzle:raw-sql",
  },
  ...among,
})

const report = (
  calls: DeclinedCallsDelta | undefined,
  options: ProjectDiffOptions = {},
  symbols: SymbolChange[] = [],
): string =>
  projectDiff(
    makeDiff({ symbols, ...(calls === undefined ? {} : { declinedCalls: calls }) }),
    options,
  )

describe("projectDiff — the calls a plugin could not classify", () => {
  it("lists each the head gained, by file and line, with the Symbol and the reason", () => {
    const md = report({
      added: [declined("totals", "tx.run", 9), declined("adHoc", "db.execute", 4)],
      removed: [],
    })
    expect(sectionOf(md, HEADING)).toEqual([
      HEADING,
      "",
      "_New calls a plugin knows as its library's and cannot say the effect of:_",
      "",
      "- `db.execute` in `adHoc` — `src/reports.ts:4` · `effects-plugin:drizzle:raw-sql`",
      "- `tx.run` in `totals` — `src/reports.ts:9` · `effects-plugin:drizzle:raw-sql`",
      "",
    ])
  })

  it("names every line a new one can be on, a row for the calls that read alike", () => {
    const added = [
      declined("totals", "db.execute", 6, { amongLines: [5, 6] }),
      declined("adHoc", "tx.run", 8, { amongLines: [7, 8, 9] }),
      declined("adHoc", "tx.run", 9, { amongLines: [7, 8, 9] }),
    ]
    const rows = sectionOf(report({ added, removed: [] }), HEADING).filter((line) =>
      line.startsWith("- "),
    )
    expect(rows).toEqual([
      "- `db.execute` in `totals` — `src/reports.ts:5`, `src/reports.ts:6`, one of them new · `effects-plugin:drizzle:raw-sql`",
      "- `tx.run` in `adHoc` — `src/reports.ts:7`, `src/reports.ts:8`, `src/reports.ts:9`, 2 of them new · `effects-plugin:drizzle:raw-sql`",
    ])
  })

  it("links each to its own line", () => {
    const md = report(
      { added: [declined("totals", "db.execute", 9)], removed: [] },
      {
        sourceUrl: ({ revision, file, line }) =>
          `https://example.test/${revision}/${file}#L${line}`,
      },
    )
    expect(md).toContain("[`src/reports.ts:9`](https://example.test/head/src/reports.ts#L9)")
  })

  it.each<[string, Parameters<typeof report>]>([
    ["the head gained none", [{ added: [], removed: [declined("totals", "db.execute", 9)] }]],
    ["the diff was written before they were compared", [undefined]],
    [
      "the Symbol that makes it is a test's, which the report lists apart",
      [
        { added: [declined("totals", "db.execute", 9)], removed: [] },
        {},
        [
          added(
            makeSymbol({
              id: "ts:src/reports.ts#totals",
              name: "totals",
              inTestFile: true,
            }),
          ),
        ],
      ],
    ],
  ])("is left out when %s", (_label, args) => {
    expect(report(...args)).not.toContain(HEADING)
  })
})
