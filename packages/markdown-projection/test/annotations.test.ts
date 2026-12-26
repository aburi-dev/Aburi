import {
  added,
  annotationsSchemaViolations,
  callDependency,
  changed,
  decorator,
  effect,
  makeDiff,
  moved,
  movedChanged,
  removed,
  symbolAt,
} from "@aburi/test-support"
import type { Symbol as IRSymbol, SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  type CallGraph,
  type ProjectDiffAnnotationsOptions,
  projectDiffAnnotations,
  projectSymbolChanges,
} from "../src"
import { relocated } from "./fixtures"

const writes = effect({ id: "db.write", target: "prisma.order.create", plugin: "effects-prisma" })

const handler = symbolAt("src/orders.controller.ts", "OrdersController.create", 8, {
  decorators: [decorator({ name: "Post", raw: 'Post("/orders")', boundary: true })],
})
const service = symbolAt("src/orders.service.ts", "OrdersService.create", 4)
const order = symbolAt("src/order.ts", "Order", 1, { kind: "interface" })
const newRoute = symbolAt("src/refunds.controller.ts", "RefundsController.create", 6, {
  decorators: [decorator({ name: "Post", raw: 'Post("/refunds")', boundary: true })],
})
const newWriter = symbolAt("src/audit.ts", "recordAudit", 12, { effects: [writes] })
const newHelper = symbolAt("src/money.ts", "roundCents", 3)
const gone = symbolAt("src/legacy.ts", "legacyTotal", 20)
const duplicated = symbolAt("src/old-money.ts", "formatCents", 2)
const restyled = symbolAt("src/format.ts", "formatTotal", 5)
const relocatedOnly = symbolAt("src/tax.ts", "taxRate", 7)
const testHelper = symbolAt("test/orders.test.ts", "makeOrder", 1, { inTestFile: true })
const generatedClient = symbolAt("src/gen/client.ts", "createClient", 1, {
  inGeneratedFile: true,
  effects: [writes],
})

const HEAD: CallGraph = {
  symbols: [handler, service, order],
  dependencies: [callDependency(handler, service)],
}

const apiChange = changed(service, { apiChanged: true, syntaxChanged: true })
const logicChange = changed(handler, { logicChanged: true, syntaxChanged: true })
const typeChange = changed(order, { shapeChanged: true, syntaxChanged: true })

const CHANGES: SymbolChange[] = [
  apiChange,
  logicChange,
  typeChange,
  added(newRoute),
  added(newWriter),
  added(newHelper),
  removed(gone),
  { status: "removed", symbol: duplicated, duplicateOf: newHelper.id },
  changed(restyled, { syntaxChanged: true }),
  moved(relocatedOnly, relocated(relocatedOnly, "src/rates/tax.ts")),
  changed(testHelper, { logicChanged: true }),
  added(generatedClient),
]

function annotate(
  changes: readonly SymbolChange[],
  options: ProjectDiffAnnotationsOptions = { head: HEAD },
) {
  return projectDiffAnnotations(makeDiff({ symbols: [...changes] }), options)
}

const where = (symbol: IRSymbol) => symbol.id

describe("projectDiffAnnotations — the report's entries a reviewer reads at the code", () => {
  it("annotates API, Logic and Type changes, an added handler or writer, and a removal, in the report's order", () => {
    expect(annotate(CHANGES).annotations.map(({ section, symbol }) => [section, symbol])).toEqual([
      ["api", where(service)],
      ["logic", where(handler)],
      ["types", where(order)],
      ["added", where(newWriter)],
      ["added", where(newRoute)],
      ["removed", where(gone)],
    ])
  })

  it.each([
    ["an added Symbol nothing calls into and that has no effect", [added(newHelper)]],
    [
      "a removal that duplicates a head Symbol",
      [{ status: "removed", symbol: duplicated, duplicateOf: newHelper.id } as const],
    ],
    ["a change to other code", [changed(restyled, { syntaxChanged: true })]],
    ["a move alone", [moved(relocatedOnly, relocated(relocatedOnly, "src/rates/tax.ts"))]],
    ["a change in a test file", [changed(testHelper, { logicChanged: true })]],
    ["an added Symbol in a generated file", [added(generatedClient)]],
  ])("leaves out %s", (_, changes: readonly SymbolChange[]) => {
    expect(annotate(changes).annotations).toEqual([])
  })

  it("says of each Symbol what the report's entry says, in the words and lines it writes", () => {
    const entries = projectSymbolChanges(CHANGES)
    const said = new Map<string, unknown>(
      CHANGES.map((change, index) => [
        ("symbol" in change ? change.symbol : change.after).id,
        entries[index],
      ]),
    )
    for (const { symbol, summary, lines } of annotate(CHANGES).annotations) {
      expect({ summary, lines }).toEqual(said.get(symbol))
    }
  })

  it("places a change and an addition at the head's lines and a removal at the base's", () => {
    const placed = annotate([logicChange, added(newWriter), removed(gone)]).annotations.map(
      ({ side, file, startLine, endLine }) => ({ side, file, startLine, endLine }),
    )
    const at = (side: "base" | "head", { source }: IRSymbol) => ({
      side,
      file: source.file,
      startLine: source.startLine,
      endLine: source.endLine,
    })
    expect(placed).toEqual([at("head", handler), at("head", newWriter), at("base", gone)])
  })

  it("names each entry by its section's heading, its Symbol's name and its kind", () => {
    const [api, types] = annotate([apiChange, typeChange]).annotations
    expect([api?.heading, api?.title]).toEqual(["⚠ API changes", "OrdersService.create (function)"])
    expect([types?.heading, types?.title]).toEqual(["🧬 Type changes", "Order (interface)"])
  })

  it("names the sections in words alone under emoji: false", () => {
    const headings = annotate([apiChange, removed(gone)], { head: HEAD, emoji: false }).annotations
    expect(headings.map(({ heading }) => heading)).toEqual(["API changes", "Removed"])
  })

  it.each([
    [
      "a changed function",
      apiChange,
      [
        { label: "Callers", text: "1 in 1 file" },
        { label: "Entry points", text: "@Post OrdersController.create" },
      ],
    ],
    [
      "a changed handler",
      logicChange,
      [
        { label: "Callers", text: "none resolved" },
        { label: "Entry points", text: "itself" },
      ],
    ],
    ["a changed type", typeChange, [{ label: "Named by", text: "none found in signatures" }]],
  ])("writes who reaches %s as plain text", (_, change, details) => {
    expect(annotate([change]).annotations[0]?.details).toEqual(details)
  })

  it("writes no details without the head's call graph", () => {
    expect(annotate([apiChange], {}).annotations[0]?.details).toEqual([])
  })

  it("carries each side's commit beside its ref when it has one", () => {
    const base = "1".repeat(40)
    const head = "2".repeat(40)
    const document = annotate(CHANGES, { head: HEAD, commits: { base, head } })
    expect([document.base, document.head]).toEqual([
      { ref: "main", commit: base },
      { ref: "HEAD", commit: head },
    ])
    expect([annotate(CHANGES).base, annotate(CHANGES).head]).toEqual([
      { ref: "main" },
      { ref: "HEAD" },
    ])
  })

  it("annotates a moved pair whose logic changed at its head's place", () => {
    const after = {
      ...relocated(service, "src/billing/orders.service.ts"),
      id: "ts:src/billing/orders.service.ts#OrdersService.create" as IRSymbol["id"],
    }
    const [annotation] = annotate([
      movedChanged(service, after, { logicChanged: true }),
    ]).annotations
    expect([annotation?.section, annotation?.file]).toEqual([
      "logic",
      "src/billing/orders.service.ts",
    ])
  })

  it("writes a document the annotations schema accepts", () => {
    const document = annotate(CHANGES, {
      head: HEAD,
      commits: { base: "a".repeat(40), head: "b".repeat(40) },
    })
    expect(annotationsSchemaViolations(document)).toEqual([])
  })
})
