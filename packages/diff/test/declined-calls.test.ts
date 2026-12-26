import { makeIR, makeSymbol } from "@aburi/test-support"
import type { DeclinedCall, IR, SkippedFile } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { diffOf, withSkipped } from "./helpers"

const FILE = "src/reports.ts"
const TOTALS = `ts:${FILE}#totals`

const declined = (overrides: Partial<Record<keyof DeclinedCall, unknown>> = {}): DeclinedCall =>
  ({
    symbolId: TOTALS,
    target: "db.execute",
    line: 5,
    plugin: "effects-drizzle",
    reason: "effects-plugin:drizzle:raw-sql",
    ...overrides,
  }) as DeclinedCall

function declining(calls: readonly DeclinedCall[], ids: readonly string[] = [TOTALS]): IR {
  const ir = makeIR({ symbols: ids.map((id) => makeSymbol({ id, name: id.split("#")[1] ?? id })) })
  return { ...ir, stats: { ...ir.stats, declinedCalls: [...calls] } }
}

describe("the declined calls of two scans", () => {
  it("lists what each side holds beyond the other, by plugin, Symbol, target and reason", () => {
    const kept = declined()
    const gained = declined({ target: "db.run", line: 9 })
    const lost = declined({ reason: "effects-plugin:drizzle:unplaced" })
    expect(diffOf(declining([kept, lost]), declining([kept, gained])).declinedCalls).toEqual({
      added: [gained],
      removed: [lost],
    })
  })

  it("counts a repeat, and passes over one that only moved to another line", () => {
    const second = declined({ line: 12 })
    expect(
      diffOf(declining([declined()]), declining([declined({ line: 7 }), second])).declinedCalls,
    ).toEqual({ added: [second], removed: [] })
  })

  it("reads the Symbols the diff pairs as one", () => {
    const renamed = "ts:src/monthly.ts#totals"
    expect(
      diffOf(declining([declined()]), declining([declined({ symbolId: renamed })], [renamed]), {
        gitRenames: new Map([[FILE, "src/monthly.ts"]]),
      }).declinedCalls,
    ).toEqual({ added: [], removed: [] })
  })

  it("leaves out one in a file the other side skipped", () => {
    const skipped: SkippedFile[] = [{ path: FILE, reason: "parse-failed" }]
    const without = withSkipped(makeIR({ symbols: [] }), skipped)
    const NONE = { added: [], removed: [] }
    expect(diffOf(without, declining([declined()])).declinedCalls).toEqual(NONE)
    expect(diffOf(declining([declined()]), without).declinedCalls).toEqual(NONE)
  })

  it("is empty for two scans that list none", () => {
    expect(diffOf(makeIR({ symbols: [] }), makeIR({ symbols: [] })).declinedCalls).toEqual({
      added: [],
      removed: [],
    })
  })
})
