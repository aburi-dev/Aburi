import {
  call,
  changed,
  componentId,
  effect,
  makeSymbol,
  rule,
  sectionOf,
  sig,
} from "@aburi/test-support"
import type { Symbol as IRSymbol, SymbolChange, SymbolDelta } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { namedSymbol, none, projectChanges, signature } from "./fixtures"

/** The lines of the first `diff` block in a report. */
function blockOf(md: string): string[] {
  const start = md.indexOf("```diff\n")
  if (start === -1) throw new Error(`no diff block in:\n${md}`)
  const body = md.slice(start + "```diff\n".length)
  return body.slice(0, body.indexOf("\n```")).split("\n")
}

function deltaBlock(
  flags: Partial<SymbolDelta>,
  before: Partial<IRSymbol> = {},
  after: Partial<IRSymbol> = {},
  others: SymbolChange[] = [],
): string[] {
  const base = namedSymbol("Foo", before)
  return blockOf(
    projectChanges([
      changed(base, { apiChanged: false, logicChanged: true, ...flags }, after),
      ...others,
    ]),
  )
}

const helper = makeSymbol({ id: "ts:src/helper.ts#helper", name: "helper" })
const audit = makeSymbol({ id: "ts:src/audit.ts#audit", name: "audit" })

describe("a changed Symbol's delta, as a diff block", () => {
  it("opens a diff fence under the heading and the File line", () => {
    const md = projectChanges([
      changed(namedSymbol("Foo"), {
        apiChanged: true,
        signature: signature({ throws: { ...none(), added: ["NotFound"] } }),
      }),
    ])
    expect(sectionOf(md, "## ⚠ API changes")).toEqual([
      "## ⚠ API changes",
      "",
      "### `Foo` *(function)*",
      "**File**: `src/Foo.ts:1`",
      "",
      "```diff",
      "+ throws     NotFound",
      "```",
      "",
    ])
  })

  it("writes what the base had as - lines before what the head has as + lines", () => {
    expect(
      deltaBlock(
        {
          apiChanged: true,
          logicChanged: false,
          signature: signature({
            outputs: { ...none(), added: ["Promise<Receipt>"], removed: ["Promise<Order>"] },
            inputs: {
              ...none(),
              added: [{ name: "id", type: "OrderId" }],
              removed: [{ name: "order", type: "Order" }],
            },
            asyncChanged: true,
          }),
        },
        { signature: sig({ async: false }) },
        { signature: sig({ async: true }) },
      ),
    ).toEqual([
      "- returns    Promise<Order>",
      "+ returns    Promise<Receipt>",
      "- param      order: Order",
      "+ param      id: OrderId",
      "+ async",
    ])
  })

  it("gives a rule its line, and a loop its kind", () => {
    expect(
      deltaBlock({
        logicChanged: true,
        rules: {
          ...none(),
          added: [rule({ type: "loop", condition: "const x of xs", loopKind: "for", line: 9 })],
          removed: [rule({ type: "guard", condition: "roles.length === 0", line: 40 })],
        },
      }),
    ).toEqual(["- guard      roles.length === 0  L40", "+ loop       const x of xs (for)  L9"])
  })

  it("sets a modified element's base beside it as a - line, when the base can be told", () => {
    const was = rule({ type: "guard", condition: "amount < 0", line: 4 })
    const now = rule({ type: "guard", condition: "amount <= 0", line: 4 })
    expect(
      deltaBlock(
        { logicChanged: true, rules: { ...none(), modified: [now] } },
        { rules: [was] },
        { rules: [now] },
      ),
    ).toEqual(["- guard      amount < 0  L4", "+ guard      amount <= 0  L4"])
  })

  it("marks a modified element whose base cannot be told as changed", () => {
    const now = rule({ type: "guard", condition: "amount <= 0", line: 4 })
    expect(
      deltaBlock(
        { logicChanged: true, rules: { ...none(), modified: [now] } },
        {},
        { rules: [now] },
      ),
    ).toEqual(["+ guard      amount <= 0  L4  # changed"])
  })

  it("writes an effect with its id, target, origin, plugin and badge", () => {
    const effects = [
      effect({
        id: "db.write",
        target: "prisma.audit.create",
        plugin: "effects-prisma",
        line: 75,
        confidence: "medium",
      }),
      effect({
        id: "db.read",
        target: "repo.find",
        plugin: "effects-prisma",
        propagated: true,
        derivedFrom: ["ts:src/repo.ts#Repo.find"],
      }),
    ]
    expect(deltaBlock({ effects: { ...none(), added: effects } }, {}, { effects })).toEqual([
      "+ effect     db.write prisma.audit.create  L75 [effects-prisma] ⚠ medium",
      "+ effect     db.read repo.find  via Repo.find [effects-prisma]",
    ])
  })

  it("says what happened to each resolved callee in this diff, and gathers the unresolved calls", () => {
    expect(
      deltaBlock(
        {
          logicChanged: true,
          calls: {
            ...none(),
            added: [
              call({ target: "helper", line: 3, resolved: helper.id }),
              call({ target: "log", line: 4 }),
              call({ target: "log", line: 8 }),
              call({ target: "Map", line: 5 }),
              call({ target: "audit", line: 6, resolved: audit.id }),
            ],
            removed: [call({ target: "legacy", line: 2 })],
          },
        },
        {},
        {},
        [
          { status: "added", symbol: helper },
          changed(audit, { logicChanged: true, syntaxChanged: true }),
        ],
      ),
    ).toEqual([
      "- calls      legacy  # unresolved",
      "+ call       helper  # new function",
      "+ call       audit  # logic and syntax changed",
      "+ calls      log ×2, Map  # unresolved",
      "  logic fingerprint changed; no field-level detail was recorded",
    ])
  })

  it("writes a change of what a call resolves to as the two resolutions", () => {
    const was = call({ target: "useInvoices", line: 15, resolved: "ts:src/hooks.ts#useInvoices" })
    const now = call({ target: "useInvoices", line: 15, resolved: null })
    expect(
      deltaBlock({ calls: { ...none(), modified: [now] } }, { calls: [was] }, { calls: [now] }),
    ).toEqual([
      "- call       useInvoices  # resolves to useInvoices",
      "+ call       useInvoices  # unresolved",
      "  logic fingerprint changed; no field-level detail was recorded",
    ])
  })

  it("writes a single value that changed as its two sides", () => {
    expect(
      deltaBlock(
        {
          apiChanged: true,
          logicChanged: false,
          componentChanged: true,
          visibilityChanged: true,
          confidenceChanged: true,
        },
        { component: null, visibility: "internal", confidence: "high" },
        { component: componentId("billing"), visibility: "public", confidence: "medium" },
      ),
    ).toEqual([
      "+ component  billing",
      "- visibility internal",
      "+ visibility public",
      "- confidence high",
      "+ confidence medium",
    ])
  })

  it("writes a fingerprint flag nothing explains as an unmarked line", () => {
    expect(deltaBlock({ apiChanged: true, logicChanged: false })).toEqual([
      "  API fingerprint changed; no field-level detail was recorded",
    ])
  })
})

describe("an added or removed Symbol, as a diff block", () => {
  const symbol = makeSymbol({
    id: "ts:src/a.ts#refund",
    name: "refund",
    signature: sig({ inputs: [{ name: "id", type: "string" }], outputs: ["Promise<void>"] }),
    rules: [rule({ type: "guard", condition: "!order.canRefund", line: 3 })],
    effects: [
      effect({ id: "db.write", target: "prisma.order.update", plugin: "effects-prisma", line: 5 }),
    ],
    calls: [call({ target: "find", line: 2 }), call({ target: "find", line: 4 })],
  })

  it.each<[string, SymbolChange, string, string]>([
    ["an added", { status: "added", symbol }, "## ➕ Added", "+"],
    ["a removed", { status: "removed", symbol }, "## ➖ Removed", "-"],
  ])("writes every part of %s Symbol on lines of one sign", (_, change, heading, sign) => {
    const md = projectChanges([change])
    expect(sectionOf(md, heading).slice(2, 4)).toEqual([
      "### `refund` *(function)*",
      "**File**: `src/a.ts:1`",
    ])
    expect(blockOf(md)).toEqual([
      `${sign} signature  (id: string): Promise<void>`,
      `${sign} guard      !order.canRefund  L3`,
      `${sign} effect     db.write prisma.order.update  L5 [effects-prisma]`,
      `${sign} calls      find ×2  # unresolved`,
    ])
  })
})

describe("an unknown Symbol, which is no change to sign", () => {
  it("keeps the Symbol block, its calls on one line, each target once", () => {
    const symbol = makeSymbol({
      id: "ts:src/a.ts#handle",
      name: "handle",
      calls: [
        call({ target: "save", line: 7 }),
        call({ target: "log", line: 3 }),
        call({ target: "log", line: 9 }),
      ],
    })
    const section = sectionOf(
      projectChanges([{ status: "unknown", symbol, absentFrom: "head", reason: "parse-failed" }]),
      "## ❔ Unknown",
    )
    expect(section).toContain("**Calls**: `log` ×2, `save`")
    expect(section.join("\n")).not.toContain("```diff")
  })
})
