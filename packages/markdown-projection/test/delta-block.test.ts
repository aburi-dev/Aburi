import { call, changed, effect, makeSymbol, rule, sectionOf, sig } from "@aburi/test-support"
import type { SymbolChange, SymbolDelta, SymbolUnknown } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { none, projectChanges, renderDelta, signature } from "./fixtures"
import { diffBlockOf } from "./markdown"

const helper = makeSymbol({ id: "ts:src/helper.ts#helper", name: "helper" })
const audit = makeSymbol({ id: "ts:src/audit.ts#audit", name: "audit" })
const save = makeSymbol({ id: "ts:src/repo.ts#save", name: "save" })
const getUser = makeSymbol({ id: "ts:src/users.ts#get", name: "get" })
const getOrder = makeSymbol({ id: "ts:src/orders.ts#get", name: "get" })

/** Calls explain the syntax flag alone, so a logic change of calls alone ends with this note. */
const LOGIC_NOTE = "  logic fingerprint changed; no field-level detail was recorded"

/** The block of a logic change whose calls moved as `calls` says, beside `others`. */
function callBlock(calls: Partial<SymbolDelta["calls"]>, others: SymbolChange[] = []): string[] {
  return diffBlockOf(
    renderDelta(
      {
        apiChanged: false,
        logicChanged: true,
        syntaxChanged: true,
        calls: { ...none(), ...calls },
      },
      {},
      {},
      others,
    ),
    "### `Foo`",
  )
}

describe("a changed Symbol's delta, as a diff block", () => {
  it("opens a diff fence under the heading and the File line", () => {
    const md = renderDelta({ signature: signature({ throws: { ...none(), added: ["NotFound"] } }) })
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
    const md = renderDelta(
      {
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
    )
    expect(diffBlockOf(md)).toEqual([
      "- returns    Promise<Order>",
      "+ returns    Promise<Receipt>",
      "- param      order: Order",
      "+ param      id: OrderId",
      "+ async",
    ])
  })

  it("gives a rule its line, and a loop its kind", () => {
    const md = renderDelta({
      apiChanged: false,
      logicChanged: true,
      rules: {
        ...none(),
        added: [rule({ type: "loop", condition: "const x of xs", loopKind: "for", line: 9 })],
        removed: [rule({ type: "guard", condition: "roles.length === 0", line: 40 })],
      },
    })
    expect(diffBlockOf(md)).toEqual([
      "- guard      roles.length === 0  base L40",
      "+ loop       const x of xs (for)  L9",
    ])
  })
})

describe("a changed Symbol's call lines", () => {
  it("says what happened to each resolved callee in this diff, and gathers the unresolved calls", () => {
    const block = callBlock(
      {
        added: [
          call({ target: "helper", line: 3, resolved: helper.id }),
          call({ target: "log", line: 4 }),
          call({ target: "log", line: 8 }),
          call({ target: "Map", line: 5 }),
          call({ target: "audit", line: 6, resolved: audit.id }),
        ],
        removed: [call({ target: "legacy", line: 2 })],
      },
      [
        { status: "added", symbol: helper },
        changed(audit, { logicChanged: true, syntaxChanged: true }),
      ],
    )
    expect(block).toEqual([
      "- calls      legacy  # unresolved",
      "+ call       helper  # new function",
      "+ call       audit  # logic and syntax changed",
      "+ calls      log ×2, Map  # unresolved",
      LOGIC_NOTE,
    ])
  })

  it("says which callee is passed by reference, after what happened to it", () => {
    const save = { target: "save", resolved: "ts:src/a.ts#save" }
    const block = callBlock(
      {
        added: [
          call({ target: "helper", line: 3, resolved: helper.id, passed: true }),
          call({ ...save, line: 4 }),
          call({ ...save, line: 5, passed: true }),
        ],
      },
      [{ status: "added", symbol: helper }],
    )
    expect(block).toEqual([
      "+ call       helper  # new function, passed by reference",
      "+ call       save",
      "+ call       save  # passed by reference",
      LOGIC_NOTE,
    ])
  })

  const chained = (count: number, last: string) =>
    `program.command${".option".repeat(count)}${last}`

  it.each<[string, string, string]>([
    [
      "counts a segment repeated three times or more",
      chained(21, ".action"),
      "program.command.option×21.action",
    ],
    ["counts one a chain ends in", chained(3, ""), "program.command.option×3"],
    ["counts one between `::`", "Node::parent::parent::parent::kind", "Node::parent×3::kind"],
    ["writes one repeated twice as it is", "node.parent.parent.kind", "node.parent.parent.kind"],
    ["counts whole segments only", "a.bb.b.b.c", "a.bb.b.b.c"],
    [
      "keeps the start and the called member of one still too long",
      `first.${"middle".repeat(30)}.build`,
      `first.${"middle".repeat(18)}m...build`,
    ],
  ])("%s", (_label, target, written) => {
    expect(callBlock({ added: [call({ target, line: 3 })] }, [])).toEqual([
      `+ calls      ${written}  # unresolved`,
      LOGIC_NOTE,
    ])
  })

  it("keeps a target's unresolved call apart from its resolved one", () => {
    const block = callBlock(
      {
        added: [
          call({ target: "save", line: 3, resolved: save.id }),
          call({ target: "save", line: 7 }),
        ],
      },
      [changed(save, { apiChanged: true })],
    )
    expect(block).toEqual([
      "+ call       save  # API changed",
      "+ calls      save  # unresolved",
      LOGIC_NOTE,
    ])
  })

  it("gives a target that resolves to two Symbols a line for each, with its own callee's change", () => {
    const block = callBlock(
      {
        added: [
          call({ target: "get", line: 3, resolved: getUser.id }),
          call({ target: "get", line: 5, resolved: getOrder.id }),
          call({ target: "get", line: 9, resolved: getOrder.id }),
        ],
      },
      [changed(getUser, { apiChanged: true }), { status: "added", symbol: getOrder }],
    )
    expect(block).toEqual([
      "+ call       get  # API changed",
      "+ call       get ×2  # new function",
      LOGIC_NOTE,
    ])
  })
})

describe("an added or removed Symbol, as a diff block", () => {
  const symbol = makeSymbol({
    id: "ts:src/a.ts#refund",
    name: "refund",
    signature: sig({
      inputs: [{ name: "id", type: "string" }],
      outputs: ["Promise<void>"],
      overloads: [sig({ inputs: [{ name: "id", type: '"last"' }], outputs: [] })],
    }),
    rules: [rule({ type: "guard", condition: "!order.canRefund", line: 3 })],
    effects: [
      effect({ id: "db.write", target: "prisma.order.update", plugin: "effects-prisma", line: 5 }),
    ],
    calls: [call({ target: "find", line: 2 }), call({ target: "find", line: 4 })],
  })

  it.each<[string, SymbolChange, string, string, string]>([
    ["an added", { status: "added", symbol }, "## ➕ Added", "+", ""],
    ["a removed", { status: "removed", symbol }, "## ➖ Removed", "-", "base "],
  ])(
    "writes every part of %s Symbol on lines of one sign, in its revision",
    (_, change, heading, sign, revision) => {
      const md = projectChanges([change])
      expect(sectionOf(md, heading).slice(2, 4)).toEqual([
        "### `refund` *(function)*",
        `**File**: \`src/a.ts:1\`${revision === "" ? "" : " (base)"}`,
      ])
      expect(diffBlockOf(md)).toEqual([
        `${sign} signature  (id: string): Promise<void>`,
        `${sign} overload   (id: "last")`,
        `${sign} guard      !order.canRefund  ${revision}L3`,
        `${sign} effect     db.write prisma.order.update  ${revision}L5 [effects-prisma]`,
        `${sign} calls      find ×2  # unresolved`,
      ])
    },
  )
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

  it.each<[SymbolUnknown["absentFrom"], string]>([
    ["head", "base "],
    ["base", ""],
  ])(
    "writes the lines of one the %s scan skipped in the revision that read it",
    (absentFrom, revision) => {
      const symbol = makeSymbol({
        id: "ts:src/a.ts#handle",
        name: "handle",
        rules: [rule({ type: "guard", condition: "!ok", line: 7 })],
        effects: [effect({ id: "db.write", target: "orders", plugin: "effects-prisma", line: 9 })],
      })
      const section = sectionOf(
        projectChanges([{ status: "unknown", symbol, absentFrom, reason: "parse-failed" }]),
        "## ❔ Unknown",
      )
      expect(section).toContain(`- guard: \`!ok\` (${revision}L7)`)
      expect(section).toContain(`- db.write: \`orders\` (${revision}L9) [effects-prisma]`)
    },
  )
})
