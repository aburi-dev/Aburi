import {
  call,
  decorator,
  dependency,
  effect,
  fp,
  headings,
  makeSymbol,
  rule,
  sectionOf,
  sig,
  symbolId,
  withShape,
} from "@aburi/test-support"
import type { DeclinedCall, UnresolvedCallDiagnostic } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectSymbolExplain } from "../src"
import { droppedSymbol } from "./fixtures"

const CALLER_ID = symbolId("ts:src/ctl.ts#Ctl.route")

const MEMBERS = [
  { name: "amount", text: "amount: number" },
  { name: "note", text: "note!: string" },
]

describe("projectSymbolExplain — a kept Symbol", () => {
  const symbol = makeSymbol({
    id: "ts:src/a.ts#Foo.bar",
    name: "Foo.bar",
    kind: "method",
    component: "billing",
    signature: sig({ inputs: [{ name: "id", type: "string" }], outputs: ["Promise<User>"] }),
    decorators: [
      decorator({ name: "Post", raw: "Post('/x')", boundary: true }),
      decorator({ name: "UseGuards", raw: "UseGuards(Auth)" }),
    ],
    middleware: ["requireAdmin", "validate(user)"],
    rules: [rule({ type: "throw", line: 8, what: "new E()" })],
    effects: [
      effect({ id: "db.read", target: "prisma.user.findFirst", plugin: "effects-prisma", line: 6 }),
    ],
    calls: [call({ target: "helper.doWork", line: 7 })],
    derivedBy: ["framework:nestjs:controller", "effects-plugin:prisma:read"],
    fingerprint: fp("v1"),
  })
  const md = projectSymbolExplain(symbol)

  it("gives every axis a section of its own, in a fixed order", () => {
    expect(headings(md)).toEqual([
      "## Boundary",
      "## Decorators",
      "## Signature",
      "## Middleware",
      "## Rules",
      "## Effects",
      "## Calls",
      "## Derived by",
      "## Fingerprint",
    ])
  })

  it("lists the overloads under the signature, in source order", () => {
    const overloaded = makeSymbol({
      id: "ts:src/a.ts#find",
      name: "find",
      signature: sig({
        inputs: [{ name: "id", type: "any" }],
        overloads: [
          sig({ inputs: [{ name: "id", type: "string" }] }),
          sig({ inputs: [{ name: "id", type: "number" }], outputs: ["User"] }),
        ],
      }),
    })

    expect(sectionOf(projectSymbolExplain(overloaded), "## Signature")).toEqual([
      "## Signature",
      "",
      "`(id: any): void`",
      "",
      "Overloads:",
      "",
      "- `(id: string): void`",
      "- `(id: number): User`",
      "",
    ])
  })

  it("lists the middleware in the order it runs", () => {
    expect(sectionOf(md, "## Middleware")).toEqual([
      "## Middleware",
      "",
      "`requireAdmin`, `validate(user)`",
      "",
    ])
  })

  it("opens with where the Symbol lives", () => {
    expect(md.split("\n").slice(0, 7)).toEqual([
      "# `Foo.bar` *(method)*",
      "",
      "**Component**: billing",
      "**File**: `src/a.ts:1-10`",
      "**Visibility**: public",
      "**Language**: ts",
      "",
    ])
  })

  it("lists derivedBy sorted and the fingerprint in full", () => {
    expect(sectionOf(md, "## Derived by")).toEqual([
      "## Derived by",
      "",
      "- `effects-plugin:prisma:read`",
      "- `framework:nestjs:controller`",
      "",
    ])
    expect(sectionOf(md, "## Fingerprint")).toEqual([
      "## Fingerprint",
      "",
      "- api: `000000api-v1`",
      "- logic: `000000log-v1`",
      "- syntax: `000000syn-v1`",
      "",
    ])
  })
})

describe("projectSymbolExplain — calls", () => {
  it("writes a target called from several lines once, with every line, in first-call order", () => {
    const symbol = makeSymbol({
      id: "ts:src/a.ts#run",
      name: "run",
      calls: [
        call({ target: "log", line: 9 }),
        call({ target: "load", line: 2 }),
        call({ target: "log", line: 3 }),
      ],
    })
    expect(sectionOf(projectSymbolExplain(symbol), "## Calls")).toEqual([
      "## Calls",
      "",
      "- `load` (L2)",
      "- `log` (L3, L9)",
      "",
    ])
  })
})

describe("projectSymbolExplain — a call target other pages shorten", () => {
  const chained = `program.command${".option".repeat(21)}.action`
  const longer = (middle: string) => `first.${middle.repeat(30)}.build`
  const symbol = makeSymbol({
    id: "ts:src/cli.ts#build",
    name: "build",
    calls: [chained, longer("middle"), longer("centre")].map((target, i) =>
      call({ target, line: i + 3 }),
    ),
  })

  it("is written whole under Calls and Declined effects, two long ones on a row each", () => {
    const declined: DeclinedCall = {
      symbolId: symbol.id,
      target: chained,
      line: 3,
      plugin: "effects-trpc",
      reason: "receiver not modelled",
    }
    const md = projectSymbolExplain(symbol, { declinedCalls: [declined] })

    expect(sectionOf(md, "## Calls").filter((line) => line.startsWith("- "))).toEqual([
      `- \`${chained}\` (L3)`,
      `- \`${longer("middle")}\` (L4)`,
      `- \`${longer("centre")}\` (L5)`,
    ])
    expect(sectionOf(md, "## Declined effects")).toContain(
      `- \`${chained}\` (L3) [effects-trpc]: \`receiver not modelled\``,
    )
  })
})

describe("projectSymbolExplain — a dropped Symbol", () => {
  const preamble = [
    "# `Dto` *(class)* — dropped",
    "",
    "**File**: `src/a.ts:1-10`",
    "**Drop reason**: `pure DTO`",
    "",
    "_(dropped symbols carry no rules / effects / calls, and zero api / logic / syntax fingerprints, by IR contract.)_",
    "",
  ]

  it("shows the drop reason in place of the axis sections", () => {
    expect(projectSymbolExplain(droppedSymbol("ts:src/a.ts#Dto", "pure DTO"))).toBe(
      preamble.join("\n"),
    )
  })

  it("lists the members of a data model, and the fingerprint they hash to", () => {
    const dto = withShape(
      droppedSymbol("ts:src/a.ts#Dto", "pure DTO"),
      MEMBERS,
      () => "a36992e6f29a",
    )
    expect(projectSymbolExplain(dto)).toBe(
      [
        ...preamble,
        "## Members",
        "",
        "- `amount: number`",
        "- `note!: string`",
        "",
        "## Fingerprint",
        "",
        "- shape: `a36992e6f29a`",
        "",
      ].join("\n"),
    )
  })

  it("keeps the fingerprint of a data model with no members", () => {
    const empty = withShape(droppedSymbol("ts:src/a.ts#Dto", "pure DTO"), [], () => "4f53cda18c2b")
    expect(projectSymbolExplain(empty)).toBe(
      [...preamble, "## Fingerprint", "", "- shape: `4f53cda18c2b`", ""].join("\n"),
    )
  })
})

describe("projectSymbolExplain — a kept Symbol an interface merges into", () => {
  const companion = withShape(
    makeSymbol({ id: "ts:src/a.ts#Invoice", name: "Invoice", kind: "namespace" }),
    MEMBERS,
    () => "a36992e6f29a",
  )
  const md = projectSymbolExplain(companion)

  it("lists the interface's members", () => {
    expect(sectionOf(md, "## Members")).toEqual([
      "## Members",
      "",
      "- `amount: number`",
      "- `note!: string`",
      "",
    ])
  })

  it("adds their fingerprint below the other three", () => {
    expect(sectionOf(md, "## Fingerprint").slice(2)).toEqual([
      `- api: \`${companion.fingerprint.api}\``,
      `- logic: \`${companion.fingerprint.logic}\``,
      `- syntax: \`${companion.fingerprint.syntax}\``,
      "- shape: `a36992e6f29a`",
      "",
    ])
  })
})

describe("projectSymbolExplain — ## Called by", () => {
  const helper = makeSymbol({ id: "ts:src/util.ts#helper", name: "helper" })
  const callFrom = (from: string) =>
    dependency({ from, to: "ts:src/util.ts#helper", via: "call", direction: "outbound" })

  it("lists every caller once, sorted, from the call edges into this Symbol", () => {
    const md = projectSymbolExplain(helper, {
      dependencies: [
        callFrom("ts:src/z.ts#z"),
        callFrom("ts:src/a.ts#a"),
        callFrom("ts:src/z.ts#z"),
        dependency({ from: "ts:src/b.ts#b", to: "ts:src/util.ts#helper", via: "import" }),
        dependency({ from: "ts:src/c.ts#c", to: "ts:src/util.ts#other", via: "call" }),
      ],
    })
    expect(sectionOf(md, "## Called by")).toEqual([
      "## Called by",
      "",
      "- `ts:src/a.ts#a`",
      "- `ts:src/z.ts#z`",
      "",
    ])
  })

  it.each([
    ["no call edge targets this Symbol", { dependencies: [] }],
    ["no dependencies are supplied", {}],
  ])("is left out when %s", (_, context) => {
    expect(projectSymbolExplain(helper, context)).not.toContain("## Called by")
  })
})

describe("projectSymbolExplain — ## Call resolution", () => {
  function caller() {
    return makeSymbol({
      id: CALLER_ID,
      name: "Ctl.route",
      calls: [
        { target: "User.save", line: 16, resolved: null },
        { target: "svc.refund", line: 12, resolved: symbolId("ts:src/svc.ts#Svc.refund") },
        { target: "factory.save", line: 14, resolved: null },
      ],
    })
  }

  const diagnostics: UnresolvedCallDiagnostic[] = [
    { symbolId: CALLER_ID, target: "factory.save", line: 14, bucket: "dynamic", candidates: [] },
    {
      symbolId: CALLER_ID,
      target: "User.save",
      line: 16,
      bucket: "ambiguous",
      candidates: ["ts:src/a.ts#User.save", "ts:src/b.ts#User.save"].map(symbolId),
    },
  ]

  it("writes one row per call site, by line, with the resolved callee or the bucket", () => {
    expect(
      sectionOf(
        projectSymbolExplain(caller(), { unresolvedCalls: diagnostics }),
        "## Call resolution",
      ),
    ).toEqual([
      "## Call resolution",
      "",
      "| line | target | resolved | bucket | candidates |",
      "|---|---|---|---|---|",
      "| 12 | `svc.refund` | `ts:src/svc.ts#Svc.refund` | — | — |",
      "| 14 | `factory.save` | — | `dynamic` | — |",
      "| 16 | `User.save` | — | `ambiguous` | `ts:src/a.ts#User.save`<br>`ts:src/b.ts#User.save` |",
      "",
    ])
  })

  it("ignores diagnostics belonging to other Symbols", () => {
    const md = projectSymbolExplain(caller(), {
      unresolvedCalls: [
        {
          symbolId: symbolId("ts:src/other.ts#other"),
          target: "factory.save",
          line: 14,
          bucket: "no-match",
          candidates: [],
        },
      ],
    })
    expect(md).toContain("| 14 | `factory.save` | — | — | — |")
    expect(md).not.toContain("no-match")
  })

  it("says so explicitly when the Symbol has no call sites", () => {
    const md = projectSymbolExplain(makeSymbol({ id: CALLER_ID, name: "Ctl.route" }), {
      unresolvedCalls: [],
    })
    expect(sectionOf(md, "## Call resolution")).toEqual([
      "## Call resolution",
      "",
      "_(no call sites)_",
      "",
    ])
  })

  it("leaves the default output byte-identical when no diagnostics are supplied", () => {
    const withoutContext = projectSymbolExplain(caller())
    expect(withoutContext).not.toContain("Call resolution")
    expect(projectSymbolExplain(caller(), { dependencies: [] })).toBe(withoutContext)
  })
})

describe("projectSymbolExplain — ## Declined effects", () => {
  const owner = makeSymbol({
    id: CALLER_ID,
    name: "Ctl.route",
    effects: [
      effect({
        id: "network.rpc",
        target: "client.user.create.mutate",
        plugin: "effects-trpc",
        line: 4,
      }),
    ],
    calls: [
      call({ target: "t.procedure.query", line: 9 }),
      call({ target: "db.execute", line: 3 }),
    ],
  })
  const declined = (
    target: string,
    line: number,
    plugin: string,
    reason: string,
    symbol: string = CALLER_ID,
  ): DeclinedCall => ({ symbolId: symbolId(symbol), target, line, plugin, reason })

  it("names each call this Symbol's plugins declined, by line, after its effects", () => {
    const md = projectSymbolExplain(owner, {
      declinedCalls: [
        declined("t.procedure.query", 9, "effects-trpc", "effects-plugin:trpc:procedure-query"),
        declined("db.execute", 3, "effects-drizzle", "effects-plugin:drizzle:raw-sql"),
        declined("db.execute", 3, "effects-custom", "raw `sql`"),
        declined("other.call", 1, "effects-trpc", "elsewhere", "ts:src/other.ts#other"),
      ],
    })
    expect(headings(md)).toEqual([
      "## Effects",
      "## Declined effects",
      "## Calls",
      "## Fingerprint",
    ])
    expect(sectionOf(md, "## Declined effects")).toEqual([
      "## Declined effects",
      "",
      "- `db.execute` (L3) [effects-custom]: `` raw `sql` ``",
      "- `db.execute` (L3) [effects-drizzle]: `effects-plugin:drizzle:raw-sql`",
      "- `t.procedure.query` (L9) [effects-trpc]: `effects-plugin:trpc:procedure-query`",
      "",
    ])
  })

  it.each([
    [
      "no decline names this Symbol",
      { declinedCalls: [declined("x", 1, "effects-trpc", "r", "ts:src/o.ts#o")] },
    ],
    ["the IR records no declines", {}],
  ])("is left out when %s", (_, context) => {
    expect(projectSymbolExplain(owner, context)).toBe(projectSymbolExplain(owner))
    expect(projectSymbolExplain(owner, context)).not.toContain("## Declined effects")
  })
})

describe("projectSymbolExplain — an effect's clauses", () => {
  const listing = (clauses: string[]) =>
    sectionOf(
      projectSymbolExplain(
        makeSymbol({
          id: "ts:src/orders.ts#remove",
          name: "remove",
          effects: [
            effect({ id: "db.write", target: "db.delete", plugin: "effects-drizzle", clauses }),
          ],
        }),
      ),
      "## Effects",
    )

  it("follow its target", () => {
    expect(listing(["returning", "where"])).toContain(
      "- db.write: `db.delete (returning, where)` (L1) [effects-drizzle]",
    )
  })

  it("are counted past the twelfth", () => {
    const columns = Array.from({ length: 14 }, (_, i) => `data.c${String(i).padStart(2, "0")}`)
    const [row] = listing(columns).filter((line) => line.startsWith("- "))
    expect(row).toContain(`(${columns.slice(0, 12).join(", ")}, and 2 more)`)
  })
})

describe("projectSymbolExplain — routes and requests", () => {
  const SERVER_ID = "ts:src/invoices.ts#InvoicesController.create"

  it("lists the routes a Symbol serves after its middleware, by protocol", () => {
    const md = projectSymbolExplain(
      makeSymbol({
        id: SERVER_ID,
        name: "InvoicesController.create",
        middleware: ["auth"],
        routes: [
          { protocol: "http", method: "POST", path: "*/invoices" },
          { protocol: "trpc", method: "mutation", path: "invoice.create" },
        ],
      }),
    )
    expect(headings(md).slice(0, 2)).toEqual(["## Middleware", "## Routes"])
    expect(sectionOf(md, "## Routes")).toEqual([
      "## Routes",
      "",
      "- HTTP `POST */invoices`",
      "- tRPC `mutation invoice.create`",
      "",
    ])
  })

  it("lists each request by line after the effects, with what serves it", () => {
    const md = projectSymbolExplain(
      makeSymbol({
        id: "ts:web/form.ts#submit",
        name: "submit",
        effects: [
          effect({
            id: "network.http",
            target: "fetch",
            plugin: "effects-fetch",
            line: 9,
            request: { protocol: "http", method: "GET", path: "*/rates" },
          }),
          effect({
            id: "network.http",
            target: "fetch",
            plugin: "effects-fetch",
            line: 4,
            request: {
              protocol: "http",
              method: "POST",
              path: "/invoices",
              servedBy: [symbolId(SERVER_ID), symbolId("py:api/invoices.py#create")],
            },
          }),
          effect({ id: "db.read", target: "db.get", plugin: "effects-prisma", line: 2 }),
        ],
      }),
    )
    expect(headings(md).slice(0, 2)).toEqual(["## Effects", "## Requests"])
    expect(sectionOf(md, "## Requests")).toEqual([
      "## Requests",
      "",
      `- HTTP \`POST /invoices\` (L4) → \`${SERVER_ID}\`, \`py:api/invoices.py#create\``,
      "- HTTP `GET */rates` (L9)",
      "",
    ])
  })

  it("lists the Symbols whose requests this one serves, from the http edges into it", () => {
    const md = projectSymbolExplain(
      makeSymbol({ id: SERVER_ID, name: "InvoicesController.create" }),
      {
        dependencies: [
          dependency({ from: "ts:web/z.ts#z", to: SERVER_ID, via: "http", effect: "network.http" }),
          dependency({ from: "ts:web/a.ts#a", to: SERVER_ID, via: "http", effect: "network.http" }),
          dependency({ from: "ts:web/c.ts#c", to: SERVER_ID, via: "call" }),
        ],
      },
    )
    expect(sectionOf(md, "## Requested by")).toEqual([
      "## Requested by",
      "",
      "- `ts:web/a.ts#a`",
      "- `ts:web/z.ts#z`",
      "",
    ])
  })

  it("writes none of the three sections for a Symbol that serves and sends nothing", () => {
    const md = projectSymbolExplain(makeSymbol({ id: "ts:src/a.ts#a", name: "a" }), {
      dependencies: [],
    })
    expect(headings(md)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/Routes|Requests|Requested by/)]),
    )
  })
})
