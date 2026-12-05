import { changed, decorator, dependency, makeDiff, sectionOf, symbolAt } from "@aburi/test-support"
import type { Symbol as IRSymbol, SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectDiff } from "../src"

const handler = symbolAt("src/invoice.controller.ts", "InvoiceController.create", 10, {
  decorators: [decorator({ name: "Post", raw: 'Post("/invoices")', boundary: true })],
})
const service = symbolAt("src/invoice.service.ts", "InvoiceService.create", 5)
const helper = symbolAt("src/money.ts", "roundCents", 1)
const formatter = symbolAt("src/format.ts", "formatTotal", 3, { visibility: "internal" })
const exported = symbolAt("src/index.ts", "printInvoice", 1)
const spec = symbolAt("test/money.test.ts", "<module>", 1, { inTestFile: true })

const HEAD = {
  symbols: [handler, service, helper, formatter, exported, spec],
  dependencies: [
    dependency({ from: handler.id, to: service.id, via: "call" }),
    dependency({ from: service.id, to: helper.id, via: "call" }),
    dependency({ from: formatter.id, to: helper.id, via: "call" }),
    dependency({ from: exported.id, to: formatter.id, via: "call" }),
    dependency({ from: spec.id, to: helper.id, via: "call" }),
  ],
}

function project(changes: SymbolChange[], head: typeof HEAD | null = HEAD): string {
  return projectDiff(makeDiff({ symbols: changes }), head === null ? {} : { head })
}

function entryOf(md: string, heading: string, symbol: IRSymbol): string[] {
  const section = sectionOf(md, heading)
  const start = section.indexOf(`### \`${symbol.name}\` *(function)*`)
  return section.slice(start, section.indexOf("```diff", start))
}

describe("an entry's callers and entry points", () => {
  it("counts the resolved callers by file, the test callers apart, and walks up to each entry point", () => {
    const md = project([changed(helper, { logicChanged: true })])
    expect(entryOf(md, "## 🔧 Logic changes", helper)).toEqual([
      "### `roundCents` *(function)*",
      "**File**: `src/money.ts:1`",
      "**Callers**: 2 in 2 files · 1 in tests",
      "**Entry points**: `InvoiceController.create`, `printInvoice`",
      "",
    ])
  })

  it("says how many of the callers this diff changed too", () => {
    const md = project([
      changed(helper, { logicChanged: true }),
      changed(service, { logicChanged: true }),
    ])
    expect(entryOf(md, "## 🔧 Logic changes", helper)).toContain(
      "**Callers**: 2 in 2 files · 1 changed here · 1 in tests",
    )
  })

  it("says none were resolved rather than that nothing calls it", () => {
    const md = project([changed(handler, { logicChanged: true })])
    expect(entryOf(md, "## 🔧 Logic changes", handler)).toContain("**Callers**: none resolved")
  })

  it("names no entry point for a public Symbol no resolved call reaches, whose callers may be unresolved", () => {
    const md = project([changed(exported, { logicChanged: true })])
    expect(entryOf(md, "## 🔧 Logic changes", exported)).toEqual([
      "### `printInvoice` *(function)*",
      "**File**: `src/index.ts:1`",
      "**Callers**: none resolved",
      "",
    ])
  })

  it("calls a boundary an entry point itself", () => {
    const md = project([changed(handler, { logicChanged: true })])
    expect(entryOf(md, "## 🔧 Logic changes", handler)).toContain("**Entry points**: itself")
  })

  it("names three entry points and counts the rest", () => {
    const roots = [1, 2, 3, 4, 5].map((n) => symbolAt(`src/r${n}.ts`, `root${n}`, 1))
    const md = project([changed(helper, { logicChanged: true })], {
      symbols: [helper, ...roots],
      dependencies: roots.map((root) => dependency({ from: root.id, to: helper.id, via: "call" })),
    })
    expect(entryOf(md, "## 🔧 Logic changes", helper)).toContain(
      "**Entry points**: `root1`, `root2`, `root3` and 2 more",
    )
  })

  it("writes neither line without the head's call graph", () => {
    const md = project([changed(helper, { logicChanged: true })], null)
    expect(md).not.toContain("**Callers**")
    expect(md).not.toContain("**Entry points**")
  })

  it.each<[string, SymbolChange, string]>([
    [
      "an added Symbol, whose callers are new too",
      { status: "added", symbol: helper },
      "## ➕ Added",
    ],
    [
      "a removed Symbol, which the head no longer has",
      { status: "removed", symbol: helper },
      "## ➖ Removed",
    ],
  ])("writes neither line for %s", (_, change, heading) => {
    expect(sectionOf(project([change]), heading).join("\n")).not.toContain("**Callers**")
  })
})

describe("the overview table", () => {
  const THREE: SymbolChange[] = [
    changed(helper, { logicChanged: true }),
    changed(handler, { apiChanged: true }),
    changed(formatter, { confidenceChanged: true }, { confidence: "medium" }),
  ]

  it("lists each changed Symbol once, by section, with its counts, callers and entry points", () => {
    const md = project([
      changed(helper, {
        logicChanged: true,
        rules: {
          added: [{ type: "guard", line: 2, condition: "x < 0" }],
          removed: [],
          modified: [],
        },
        calls: {
          added: [{ target: "Math.round", line: 3, resolved: null }],
          removed: [{ target: "Math.floor", line: 3, resolved: null }],
          modified: [],
        },
      }),
      ...THREE.slice(1),
      { status: "added", symbol: exported },
    ])
    expect(sectionOf(md, "## 📋 Overview")).toEqual([
      "## 📋 Overview",
      "",
      "|  | Symbol | File | Rules | Effects | Calls | Callers | Entry points |",
      "|---|---|---|---|---|---|---|---|",
      "| ⚠ | `InvoiceController.create` | `src/invoice.controller.ts:10` |  |  |  | — | itself |",
      "| 🔧 | `roundCents` | `src/money.ts:1` | +1 |  | +1 −1 | 2 (2 files) | `InvoiceController.create` +1 |",
      "| 🎚 | `formatTotal` | `src/format.ts:3` |  |  |  | 1 (1 file) | `printInvoice` |",
      "",
    ])
  })

  it("leaves out the callers and entry points without the head's call graph", () => {
    const md = project(THREE, null)
    expect(sectionOf(md, "## 📋 Overview").slice(2, 4)).toEqual([
      "|  | Symbol | File | Rules | Effects | Calls |",
      "|---|---|---|---|---|---|",
    ])
  })

  it("is left out for fewer than three entries, whose headings say as much", () => {
    expect(project(THREE.slice(0, 2))).not.toContain("## 📋 Overview")
  })

  it("comes first, and is the first section a size cap leaves out, named in the note", () => {
    const md = project(THREE)
    expect(md.indexOf("## 📋 Overview")).toBeLessThan(md.indexOf("## 🔧 Logic changes"))
    const capped = projectDiff(makeDiff({ symbols: THREE }), {
      head: HEAD,
      maxBytes: Buffer.byteLength(md, "utf8") - 10,
    })
    expect(capped).not.toContain("## 📋 Overview")
    expect(capped).toContain("## 🔧 Logic changes")
    expect(capped).toContain("**1 section was omitted** to keep this report within")
    expect(capped).toContain(": 📋 Overview.")
  })
})
