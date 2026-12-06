import {
  changed,
  decorator,
  dependency,
  makeDiff,
  movedChanged,
  sectionOf,
  sig,
  sliceId,
  symbolAt,
  zeroFp,
} from "@aburi/test-support"
import {
  type Dependency,
  type Symbol as IRSymbol,
  representativeSymbol,
  type ShapeDelta,
  type SymbolChange,
  type SymbolDelta,
  type SymbolKind,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { type CallGraph, projectDiff } from "../src"

const FILE = "src/billing/invoice.ts"

function dataModel(
  name: string,
  kind: SymbolKind,
  line: number,
  file = FILE,
  overrides: Partial<IRSymbol> = {},
): IRSymbol {
  return symbolAt(file, name, line, {
    kind,
    dropped: true,
    dropReason: "interface (data model)",
    fingerprint: zeroFp(),
    ...overrides,
  })
}

const invoice = dataModel("Invoice", "interface", 3)
const status = dataModel("Status", "type", 9)
const dto = dataModel("CreateInvoiceDto", "class", 14)

const handler = symbolAt("src/billing/invoice.controller.ts", "InvoiceController.create", 8, {
  decorators: [decorator({ name: "Post", raw: 'Post("/invoices")', boundary: true })],
  signature: sig({
    inputs: [{ name: "dto", type: "CreateInvoiceDto" }],
    outputs: ["Promise<Invoice>"],
  }),
})
const service = symbolAt("src/billing/invoice.service.ts", "InvoiceService.issue", 4, {
  signature: sig({ outputs: ["Invoice[]"] }),
})
const lineTotal = symbolAt("src/billing/lines.ts", "lineTotal", 1, {
  signature: sig({ inputs: [{ name: "line", type: "InvoiceLine" }], outputs: ["number"] }),
})
const fixture = symbolAt("test/billing.test.ts", "makeInvoice", 1, {
  inTestFile: true,
  signature: sig({ outputs: ["Invoice"] }),
})

function calls(from: IRSymbol, to: IRSymbol): Dependency {
  return dependency({ from: from.id, to: to.id, via: "call" })
}

const HEAD: CallGraph = {
  symbols: [invoice, status, dto, handler, service, lineTotal, fixture],
  dependencies: [calls(handler, service)],
}

function members(shape: Partial<ShapeDelta>): Partial<SymbolDelta> {
  return { shapeChanged: true, shape: { added: [], removed: [], modified: [], ...shape } }
}

const TYPE_CHANGES: readonly SymbolChange[] = [
  changed(dto, members({ removed: [{ name: "note", text: "note!: string" }] })),
  changed(
    invoice,
    members({
      added: [{ name: "currency", text: "currency: string" }],
      modified: [{ name: "amount", before: "amount: number", after: "amount?: number" }],
    }),
  ),
  changed(status, members({ added: [{ name: '"void"', text: '| "void"' }] })),
]

function project(changes: readonly SymbolChange[], head: CallGraph | null = HEAD): string {
  return projectDiff(makeDiff({ symbols: [...changes] }), head === null ? {} : { head })
}

function headings(md: string): string[] {
  return md.split("\n").filter((line) => line.startsWith("## "))
}

/** The lines under the entry headed by `symbol`'s name that say what reaches it. */
function reachOf(md: string, symbol: IRSymbol): string[] {
  const lines = sectionOf(md, "## 🧬 Type changes")
  const start = lines.findIndex((line) => line.startsWith(`### \`${symbol.name}\``))
  if (start === -1) throw new Error(`no entry for ${symbol.name} in:\n${md}`)
  return lines
    .slice(start + 1, lines.indexOf("", start))
    .filter((line) => line.startsWith("**Named by**") || line.startsWith("**Entry points**"))
}

describe("Type changes", () => {
  it("folds the data models whose members changed after Logic changes, each entry with what names it", () => {
    const logic = changed(service, { logicChanged: true })
    const md = project([...TYPE_CHANGES, logic])
    expect(headings(md)).toEqual(["## 🔧 Logic changes", "## 🧬 Type changes"])
    expect(sectionOf(md, "## 🧬 Type changes")).toEqual([
      "## 🧬 Type changes",
      "",
      "<details>",
      "<summary>3 types (members added, removed or edited)</summary>",
      "",
      "### `CreateInvoiceDto` *(class)*",
      "**File**: `src/billing/invoice.ts:14`",
      "**Named by**: 1 signature in 1 file",
      "**Entry points**: `InvoiceController.create`",
      "",
      "```diff",
      "- member     note!: string",
      "```",
      "",
      "### `Invoice` *(interface)*",
      "**File**: `src/billing/invoice.ts:3`",
      "**Named by**: 2 signatures in 2 files · 1 in tests",
      "**Entry points**: `InvoiceController.create`",
      "",
      "```diff",
      "- member     amount: number",
      "+ member     amount?: number",
      "+ member     currency: string",
      "```",
      "",
      "### `Status` *(type)*",
      "**File**: `src/billing/invoice.ts:9`",
      "**Named by**: no signature",
      "",
      "```diff",
      '+ member     | "void"',
      "```",
      "",
      "</details>",
      "",
    ])
  })

  it("gives a type change no Overview row and no Slice of its own", () => {
    const logic = [handler, service, lineTotal].map((symbol) =>
      changed(symbol, { logicChanged: true }),
    )
    const changes = [...TYPE_CHANGES, ...logic]
    // A data model makes no call, so the diff gives each change a Slice of its own.
    const slices = changes.map((change) => {
      const { id } = representativeSymbol(change)
      return { id: sliceId(`slice:${id}`), members: [id] }
    })
    const md = projectDiff(makeDiff({ symbols: changes, slices }), { head: HEAD })
    const typeChanges = new Set(sectionOf(md, "## 🧬 Type changes"))
    const outside = md.split("\n").filter((line) => !typeChanges.has(line))
    for (const model of [invoice, status, dto]) {
      expect(outside.filter((line) => line.includes(`\`${model.name}\``))).toEqual([])
    }
    expect(sectionOf(md, "## 📋 Overview")).toHaveLength(8)
    expect(sectionOf(md, "## 🧵 Slice View")).toContain(
      "<summary>3 symbols with no resolved call to or from another symbol in this view</summary>",
    )
  })

  it.each<[string, CallGraph | null, string[]]>([
    ["without the head IR", null, []],
    [
      "with a head whose call graph resolves nothing",
      { symbols: HEAD.symbols, dependencies: [] },
      ["**Named by**: 2 signatures in 2 files · 1 in tests"],
    ],
    [
      "with a head declaring a second Invoice",
      {
        symbols: [...HEAD.symbols, dataModel("Invoice", "interface", 1, "src/legacy/invoice.ts")],
        dependencies: HEAD.dependencies,
      },
      [
        "**Named by**: 2 signatures in 2 files · 1 in tests · 1 other type shares the name",
        "**Entry points**: `InvoiceController.create`",
      ],
    ],
  ])("says what reaches a data model %s", (_, head, expected) => {
    expect(reachOf(project(TYPE_CHANGES, head), invoice)).toEqual(expected)
  })

  it("writes a moved data model once, in Type changes, and names it in Moved + Changed", () => {
    const pair = movedChanged(
      invoice,
      dataModel("Invoice", "interface", 3, "src/invoice.ts"),
      members({ added: [{ name: "currency", text: "currency: string" }] }),
      "dropped-weak-match",
    )
    const md = project([pair], null)
    expect(sectionOf(md, "## 🧬 Type changes").slice(5, 8)).toEqual([
      "### `Invoice` *(interface)*",
      "**File**: `src/invoice.ts:3`",
      "**Moved**: from `src/billing/invoice.ts` to `src/invoice.ts` (`dropped-weak-match`)",
    ])
    expect(sectionOf(md, "## 🔀 Moved + Changed")).toContain(
      "- `Invoice` *(interface)* — `src/invoice.ts:3` (from `src/billing/invoice.ts`) · 🧬 Type changes",
    )
    expect(md.split("\n").filter((line) => line.startsWith("### "))).toEqual([
      "### `Invoice` *(interface)*",
    ])
  })

  it("lists a test file's type change under Test files alone", () => {
    const model = dataModel("Fixture", "interface", 2, "test/fixture.ts", { inTestFile: true })
    const md = project(
      [changed(model, members({ added: [{ name: "id", text: "id: string" }] }))],
      null,
    )
    expect(headings(md)).toEqual(["## 🧪 Test files"])
    expect(sectionOf(md, "## 🧪 Test files")).toContain("**1 type change**")
  })

  it("gives way to its names only, still folded, before the sections above it shrink", () => {
    const fields = Array.from({ length: 12 }, (_, i) => ({ name: `f${i}`, text: `f${i}: string` }))
    const changes = [
      ...TYPE_CHANGES.filter((change) => representativeSymbol(change).id !== invoice.id),
      changed(invoice, members({ added: fields })),
      changed(service, { logicChanged: true }),
    ]
    const full = project(changes, null)
    const logicSection = sectionOf(full, "## 🔧 Logic changes").join("\n")
    const md = projectDiff(makeDiff({ symbols: changes }), {
      maxBytes: Buffer.byteLength(full, "utf8") - 1,
    })
    expect(md).toContain(logicSection)
    expect(sectionOf(md, "## 🧬 Type changes")).toEqual([
      "## 🧬 Type changes",
      "",
      "<details>",
      "<summary>3 types (members added, removed or edited)</summary>",
      "",
      "_Names and locations only: the full entries did not fit within the size cap._",
      "",
      "- `CreateInvoiceDto` *(class)* — `src/billing/invoice.ts:14`",
      "- `Invoice` *(interface)* — `src/billing/invoice.ts:3`",
      "- `Status` *(type)* — `src/billing/invoice.ts:9`",
      "",
      "</details>",
      "",
    ])
  })

  it("notes a members flag that no member line explains", () => {
    const md = project([changed(invoice, members({}))], null)
    expect(sectionOf(md, "## 🧬 Type changes")).toContain(
      "  shape fingerprint changed; no field-level detail was recorded",
    )
  })
})
