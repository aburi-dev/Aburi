import {
  changed,
  makeDiff,
  moved,
  sectionOf,
  sliceOf,
  symbolAt,
  withCallsTo,
} from "@aburi/test-support"
import type { SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectDiff, type SourceUrl } from "../src"
import { symbolWithBody } from "./fixtures"
import { bytes, noteOf } from "./markdown"

const sourceUrl: SourceUrl = ({ revision, file, line }) =>
  `https://example.test/${revision}/${file}#L${line}`

const ctl = symbolAt("src/ctl.ts", "Ctl.route", 42)
const svc = symbolAt("src/svc.ts", "Svc.op", 88)
const gone = symbolAt("src/gone.ts", "purge", 9)

function linked(symbols: SymbolChange[], heading: string): string[] {
  return sectionOf(projectDiff(makeDiff({ symbols }), { sourceUrl }), heading)
}

describe("projectDiff — sourceUrl", () => {
  it.each<[string, SymbolChange, string, string]>([
    [
      "a changed Symbol's file, in the head",
      changed(ctl, { logicChanged: true }),
      "## 🔧 Logic changes",
      "**File**: [`src/ctl.ts:42`](https://example.test/head/src/ctl.ts#L42)",
    ],
    [
      "a removed Symbol's file, in the base",
      { status: "removed", symbol: gone },
      "## ➖ Removed",
      "**File**: [`src/gone.ts:9`](https://example.test/base/src/gone.ts#L9) (base)",
    ],
    [
      "both lines of a move within a file, each in its own revision",
      moved(symbolAt("src/repo.ts", "Repo.save", 12), symbolAt("src/repo.ts", "UserRepo.save", 30)),
      "## 🔀 Moved",
      "- within `src/repo.ts` from `Repo.save` ([base L12](https://example.test/base/src/repo.ts#L12)) to `UserRepo.save` ([L30](https://example.test/head/src/repo.ts#L30)) (`git-rename`)",
    ],
  ])("links %s", (_, change, heading, line) => {
    expect(linked([change], heading)).toContain(line)
  })

  it("links a Slice member's row, under its short label", () => {
    const md = projectDiff(
      makeDiff({
        symbols: [
          changed(withCallsTo(ctl, [svc, 3]), { logicChanged: true }),
          changed(svc, { logicChanged: true }),
        ],
        slices: [sliceOf(ctl, svc)],
      }),
      { sourceUrl },
    )
    expect(sectionOf(md, "## 🧵 Slice View")).toContain(
      "  - `Svc.op` — logic changed · [`svc.ts:88`](https://example.test/head/src/svc.ts#L88)",
    )
  })

  it("links a row of the Overview table", () => {
    const rows = linked(
      [ctl, svc, gone].map((symbol) => changed(symbol, { logicChanged: true })),
      "## 📋 Overview",
    )
    expect(rows).toContain(
      "| 🔧 | `Ctl.route` | [`src/ctl.ts:42`](https://example.test/head/src/ctl.ts#L42) |  |  |  |",
    )
  })

  it("leaves a location it has no URL for as text", () => {
    const md = projectDiff(makeDiff({ symbols: [changed(ctl, { logicChanged: true })] }), {
      sourceUrl: () => null,
    })
    expect(md).toContain("**File**: `src/ctl.ts:42`")
  })

  it("escapes what would end a link's destination early", () => {
    const md = projectDiff(
      makeDiff({
        symbols: [changed(symbolAt("src/my file (1).ts", "f", 1), { logicChanged: true })],
      }),
      { sourceUrl },
    )
    expect(md).toContain(
      "**File**: [`src/my file (1).ts:1`](https://example.test/head/src/my%20file%20%281%29.ts#L1)",
    )
  })

  describe("under a size cap", () => {
    const added = Array.from(
      { length: 12 },
      (_, i): SymbolChange => ({
        status: "added",
        symbol: symbolWithBody(`Added${String(i).padStart(2, "0")}`),
      }),
    )
    const diff = makeDiff({ symbols: added })
    const linkedBytes = bytes(projectDiff(diff, { sourceUrl }))
    const plainBytes = bytes(projectDiff(diff))

    it("keeps the links where the linked report fits", () => {
      const md = projectDiff(diff, { sourceUrl, maxBytes: linkedBytes })
      expect(md).toBe(projectDiff(diff, { sourceUrl }))
    })

    it("leaves the links out before anything else, and says so", () => {
      const md = projectDiff(diff, { sourceUrl, maxBytes: linkedBytes - 1 })
      expect(md).not.toContain("](https://example.test/")
      expect(noteOf(md)).toBe(
        `> ⚠ **Locations are not linked** to keep this report within ${linkedBytes - 1} bytes. The full report is the same diff rendered without a size cap.`,
      )
      expect(md).toContain("**File**: `src/Added00.ts:1`")
    })

    it("names the sections it shortened beside the links it left out", () => {
      const maxBytes = plainBytes - 1
      const md = projectDiff(diff, { sourceUrl, maxBytes })
      expect(noteOf(md)).toBe(
        `> ⚠ **Locations are not linked** and **1 section lists names only** to keep this report within ${maxBytes} bytes. Names only: ➕ Added. The full report is the same diff rendered without a size cap.`,
      )
    })
  })
})
