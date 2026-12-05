import {
  call,
  changed,
  emptySummary,
  fp,
  headings,
  makeDiff,
  makeSymbol,
  rule,
  sectionOf,
} from "@aburi/test-support"
import type { Symbol as IRSymbol, SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectDiff } from "../src"
import { symbolWithBody } from "./fixtures"
import { bytes, noteOf } from "./markdown"

const COMMENT_BUDGET = 65507
const COUNT = 1200

/** Named in id order, the order the section lists them in. */
function handler(i: number): IRSymbol {
  const name = `handler${String(i).padStart(4, "0")}`
  return makeSymbol({
    id: `ts:src/handlers.ts#${name}`,
    name,
    source: {
      file: "src/handlers.ts",
      startLine: 1 + 5 * i,
      endLine: 4 + 5 * i,
      startColumn: null,
      endColumn: null,
    },
    fingerprint: fp(name),
    rules: [
      rule({
        type: "throw",
        condition: `input.length > ${i}`,
        what: 'new Error("too long")',
        line: 2 + 5 * i,
      }),
      rule({ type: "return", expr: `input.length + ${i}`, line: 3 + 5 * i }),
    ],
  })
}

const row = (symbol: IRSymbol) =>
  `- \`${symbol.name}\` *(function)* — \`${symbol.source.file}:${symbol.source.startLine}\` (base)`

/** How many of `removed` the cut Removed section names, and the rows below its cut line. */
function cutRemoved(md: string, removed: readonly IRSymbol[]) {
  const [, , cutLine = "", , ...rows] = sectionOf(md, "## ➖ Removed")
  const shown = Number(new RegExp(`first (\\d+) of ${removed.length} entries`).exec(cutLine)?.[1])
  return { shown, rows }
}

/** `md` as it would read naming one more of `removed`. */
function withOneMore(md: string, removed: readonly IRSymbol[], shown: number): string {
  const rest = removed.length - shown
  return md
    .replace(`first ${shown} of`, `first ${shown + 1} of`)
    .replace(`- … and ${rest} more`, `${row(removed[shown] as IRSymbol)}\n- … and ${rest - 1} more`)
}

const removals = (removed: readonly IRSymbol[]): SymbolChange[] =>
  removed.map((symbol) => ({ status: "removed", symbol, duplicateOf: null }))

describe("projectDiff — maxBytes over a list too long even for its names", () => {
  const removed = Array.from({ length: COUNT }, (_, i) => handler(i))
  const diff = makeDiff({
    summary: { ...emptySummary(), removed: COUNT },
    symbols: removals(removed),
  })
  const md = projectDiff(diff, { maxBytes: COMMENT_BUDGET })
  const { shown, rows } = cutRemoved(md, removed)

  it("names the first removed symbols that fit, in order, and counts the rest", () => {
    expect(bytes(md)).toBeLessThanOrEqual(COMMENT_BUDGET)
    expect(headings(md)).toEqual(["## ➖ Removed"])
    expect(shown).toBeGreaterThan(0)
    expect(rows.slice(0, shown + 1)).toEqual([
      ...removed.slice(0, shown).map(row),
      `- … and ${COUNT - shown} more`,
    ])
  })

  it("names as many as the budget holds", () => {
    expect(bytes(withOneMore(md, removed, shown))).toBeGreaterThan(COMMENT_BUDGET)
  })

  it("says in the note that the section was cut short", () => {
    expect(noteOf(md)).toBe(
      `> ⚠ **1 section was cut short** to keep this report within ${COMMENT_BUDGET} bytes: ➖ Removed. The full report is the same diff rendered without a size cap.`,
    )
  })
})

describe("projectDiff — maxBytes over a list cut short above a long list of whole entries", () => {
  const BUDGET = 12000
  const removed = Array.from({ length: 400 }, (_, i) => handler(i))
  const reviewed = (i: number) =>
    makeSymbol({
      id: `ts:src/reviewed${i}.ts#Reviewed${i}`,
      name: `Reviewed${i}`,
      fingerprint: fp(`reviewed${i}`),
      rules: Array.from({ length: 6 }, (_, r) =>
        rule({ type: "guard", condition: `input.field${r} !== null && input.other${r} > ${r}` }),
      ),
      calls: Array.from({ length: 4 }, (_, c) => call({ target: `service.method${c}` })),
    })
  const diff = makeDiff({
    summary: { ...emptySummary(), removed: removed.length, changed: 22 },
    symbols: [
      changed(symbolWithBody("ApiOne"), { apiChanged: true }),
      changed(symbolWithBody("ApiTwo"), { apiChanged: true }),
      ...removals(removed),
      ...Array.from({ length: 20 }, (_, i) =>
        changed(reviewed(i), { confidenceChanged: true }, { confidence: "medium" }),
      ),
    ],
  })
  const md = projectDiff(diff, { maxBytes: BUDGET })
  const { shown } = cutRemoved(md, removed)

  it("makes the list below names-only, as below a names-only list, to name more removals", () => {
    expect(bytes(md)).toBeLessThanOrEqual(BUDGET)
    expect(headings(md)).toEqual(["## ⚠ API changes", "## ➖ Removed", "## 🎚 Confidence changes"])
    expect(sectionOf(md, "## 🎚 Confidence changes")[2]).toBe(
      "_Names and locations only: the full entries did not fit within the size cap._",
    )
    expect(bytes(withOneMore(md, removed, shown))).toBeGreaterThan(BUDGET)
  })

  it("says which list is names only and which was cut short", () => {
    expect(noteOf(md)).toBe(
      `> ⚠ **1 section lists names only**, **1 section was cut short** and **1 section was omitted** to keep this report within ${BUDGET} bytes. Names only: 🎚 Confidence changes. Cut short: ➖ Removed. Omitted: 📋 Overview. The full report is the same diff rendered without a size cap.`,
    )
  })
})
