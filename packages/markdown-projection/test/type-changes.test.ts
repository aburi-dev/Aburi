import {
  callDependency,
  changed,
  decorator,
  headings,
  makeDiff,
  movedChanged,
  sectionOf,
  sig,
  sliceId,
  symbolAt,
  withShape,
  zeroFp,
} from "@aburi/test-support"
import {
  type Symbol as IRSymbol,
  representativeSymbol,
  type ShapeDelta,
  type ShapeMember,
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
  const symbol = symbolAt(file, name, line, {
    kind,
    dropped: true,
    dropReason: "interface (data model)",
    fingerprint: zeroFp(),
    ...overrides,
  })
  return withShape(symbol, [])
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
  signature: sig({ outputs: ["unknown"], overloads: [sig({ outputs: ["Invoice[]"] })] }),
})
const lineTotal = symbolAt("src/billing/lines.ts", "lineTotal", 1, {
  signature: sig({ inputs: [{ name: "line", type: "InvoiceLine" }], outputs: ["number"] }),
})
const fixture = symbolAt("test/billing.test.ts", "makeInvoice", 1, {
  inTestFile: true,
  signature: sig({ outputs: ["Invoice"] }),
})

const HEAD: CallGraph = {
  symbols: [invoice, status, dto, handler, service, lineTotal, fixture],
  dependencies: [callDependency(handler, service)],
}

function members(shape: Partial<ShapeDelta>): Partial<SymbolDelta> {
  return { shapeChanged: true, shape: { added: [], removed: [], modified: [], ...shape } }
}

/** `model` holding `was` in the base and `now` in the head, the diff of the two being `shape`. */
function reshaped(
  model: IRSymbol,
  [was, now]: readonly [ShapeMember[] | undefined, ShapeMember[] | undefined],
  shape: Partial<ShapeDelta>,
): SymbolChange {
  return { ...changed(withShape(model, was), members(shape)), after: withShape(model, now) }
}

const note = { name: "note", text: "note!: string" }
const currency = { name: "currency", text: "currency: string" }
const unpaid = { name: '"open"', text: '| "open"' }
const voided = { name: '"void"', text: '| "void"' }

const TYPE_CHANGES: readonly SymbolChange[] = [
  reshaped(dto, [[note], []], { removed: [note] }),
  reshaped(
    invoice,
    [
      [{ name: "amount", text: "amount: number" }],
      [{ name: "amount", text: "amount?: number" }, currency],
    ],
    {
      added: [currency],
      modified: [{ name: "amount", before: "amount: number", after: "amount?: number" }],
    },
  ),
  reshaped(status, [[unpaid], [unpaid, voided]], { added: [voided] }),
]

function project(changes: readonly SymbolChange[], head: CallGraph | null = HEAD): string {
  return projectDiff(makeDiff({ symbols: [...changes] }), head === null ? {} : { head })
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
      "**Entry points**: `@Post InvoiceController.create`",
      "",
      "```diff",
      "- member     note!: string",
      "```",
      "",
      "### `Invoice` *(interface)*",
      "**File**: `src/billing/invoice.ts:3`",
      "**Named by**: 2 signatures in 2 files · 1 in tests",
      "**Entry points**: `@Post InvoiceController.create`",
      "",
      "```diff",
      "- member     amount: number",
      "+ member     amount?: number",
      "+ member     currency: string",
      "```",
      "",
      "### `Status` *(type)*",
      "**File**: `src/billing/invoice.ts:9`",
      "**Named by**: none found in signatures",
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
        "**Entry points**: `@Post InvoiceController.create`",
      ],
    ],
  ])("says what reaches a data model %s", (_, head, expected) => {
    expect(reachOf(project(TYPE_CHANGES, head), invoice)).toEqual(expected)
  })

  it("writes a moved data model once, in Type changes, and names it in Moved + Changed", () => {
    const pair = movedChanged(
      invoice,
      withShape(dataModel("Invoice", "interface", 3, "src/invoice.ts"), [currency]),
      members({ added: [currency] }),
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

  it.each([
    ["as a member where the members name it", "@serde", false],
    ["as a decorator where they do not", "id", true],
  ])("writes a decorator that changed once, %s", (_, name, asDecorator) => {
    const [was, now] = ['#[serde(rename_all = "camelCase")]', "#[serde(untagged)]"]
    const change = {
      ...changed(withShape(dto, [{ name, text: was }]), {
        ...members({ modified: [{ name, before: was, after: now }] }),
        decorators: {
          added: [decorator({ name: "serde", raw: "serde(untagged)" })],
          removed: [decorator({ name: "serde", raw: 'serde(rename_all = "camelCase")' })],
          modified: [],
        },
      }),
      after: withShape(dto, [{ name, text: now }]),
    }
    const md = project([change], null)
    expect(md).toContain(`- member     ${was}\n+ member     ${now}\n`)
    expect(md.includes("+ decorator  @serde(untagged)")).toBe(asDecorator)
  })

  it("lists a test file's type change under Test code alone", () => {
    const model = dataModel("Fixture", "interface", 2, "test/fixture.ts", { inTestFile: true })
    const id = { name: "id", text: "id: string" }
    const md = project([reshaped(model, [[], [id]], { added: [id] })], null)
    expect(headings(md)).toEqual(["## 🧪 Test code"])
    expect(sectionOf(md, "## 🧪 Test code")).toContain("**1 type change**")
  })

  it("gives way to its names only, still folded, before the sections above it shrink", () => {
    const fields = Array.from({ length: 12 }, (_, i) => ({ name: `f${i}`, text: `f${i}: string` }))
    const changes = [
      ...TYPE_CHANGES.filter((change) => representativeSymbol(change).id !== invoice.id),
      reshaped(invoice, [[], fields], { added: fields }),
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
    const md = project([reshaped(invoice, [[], undefined], {})], null)
    expect(sectionOf(md, "## 🧬 Type changes")).toContain(
      "  members fingerprint changed; no field-level detail was recorded",
    )
  })

  it.each<[string, SymbolChange, string[]]>([
    [
      "the base",
      reshaped(invoice, [undefined, [currency]], { added: [currency] }),
      ["+ member     currency: string", "  the base records no members, so each shows as added"],
    ],
    [
      "the head",
      reshaped(invoice, [[currency], undefined], { removed: [currency] }),
      ["- member     currency: string", "  the head records no members, so each shows as removed"],
    ],
  ])("says why every member shows on one side where %s records none", (_, change, block) => {
    expect(diffBlockOf(project([change], null))).toEqual(block)
  })

  it("explains the syntax flag of a kept Symbol with the members of the interface merged into it", () => {
    const companion = symbolAt(FILE, "Invoice", 3, { kind: "namespace" })
    const amount = { name: "amount", text: "amount: number" }
    const optional = { name: "amount", text: "amount?: number" }
    const change = {
      ...changed(withShape(companion, [amount]), {
        syntaxChanged: true,
        ...members({ modified: [{ name: "amount", before: amount.text, after: optional.text }] }),
      }),
      after: withShape(companion, [optional]),
    }
    const md = project([change], null)
    expect(headings(md)).toEqual(["## 🧬 Type changes"])
    expect(diffBlockOf(md)).toEqual(["- member     amount: number", "+ member     amount?: number"])
  })
})

/** The lines of the one diff block in Type changes. */
function diffBlockOf(md: string): string[] {
  const lines = sectionOf(md, "## 🧬 Type changes")
  const start = lines.indexOf("```diff")
  return lines.slice(start + 1, lines.indexOf("```", start + 1))
}
