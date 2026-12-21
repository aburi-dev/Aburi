import {
  call,
  changed,
  componentId,
  decorator,
  effect,
  makeSymbol,
  movedChanged,
  rule,
  sig,
} from "@aburi/test-support"
import type { Effect, Symbol as IRSymbol, SymbolChange, SymbolDelta } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { none, projectChanges, renamedPair, signature } from "./fixtures"

const f = makeSymbol({ id: "ts:src/a.ts#f", name: "f" })
const note = (side: string) => `  ${side} fingerprint changed; no field-level detail was recorded`

const AXES = [
  ["api", "apiChanged", "API"],
  ["logic", "logicChanged", "logic"],
  ["syntax", "syntaxChanged", "syntax"],
] as const

type Axis = (typeof AXES)[number][0]

/** A change whose delta block holds `row`, under the fingerprint flags it is handed. */
type RowCase = readonly [
  label: string,
  change: (flags: Partial<SymbolDelta>) => SymbolChange,
  row: string,
  explains: readonly Axis[],
]

const functionWith = (signatureOf: Parameters<typeof sig>[0]) =>
  makeSymbol({ ...f, signature: sig(signatureOf) })

const PAYMENT = { id: "db.write", target: "prisma.payment.create", plugin: "effects-prisma" }
const AUDIT = { id: "db.write", target: "prisma.audit.create", plugin: "effects-prisma" }
const FETCH = { id: "network.http", target: "fetch", plugin: "effects-fetch" }
const fromCallee = { propagated: true, derivedFrom: ["ts:src/b.ts#charge"] }

/** `before` → `after` with the effects delta the diff writes for it. */
const effectsChange = (
  before: Effect[],
  after: Effect[],
  effects: Partial<NonNullable<SymbolDelta["effects"]>>,
  flags: Partial<SymbolDelta>,
  extra: Partial<SymbolDelta> = {},
) =>
  changed(
    makeSymbol({ ...f, effects: before }),
    { ...flags, ...extra, effects: { ...none(), ...effects } },
    { effects: after },
  )

const ROWS: readonly RowCase[] = [
  [
    "a name whose last segment changed",
    (flags) => renamedPair("parseAmount", "src/a.ts", "readAmount", "src/a.ts", flags),
    "- name       parseAmount\n+ name       readAmount",
    ["api"],
  ],
  [
    "a name whose owner alone changed",
    (flags) => renamedPair("Repo.save", "src/a.ts", "UserRepo.save", "src/a.ts", flags),
    "- name       Repo.save\n+ name       UserRepo.save",
    [],
  ],
  [
    "a kind",
    (flags) => changed(f, flags, { kind: "class" }),
    "- kind       function\n+ kind       class",
    ["api", "syntax"],
  ],
  [
    "an extKind",
    (flags) =>
      changed(makeSymbol({ ...f, extKind: "framework:react:component" }), flags, { extKind: null }),
    "- extKind    framework:react:component\n",
    ["api"],
  ],
  [
    "a return type",
    (flags) =>
      changed(
        functionWith({ outputs: ["string"] }),
        {
          ...flags,
          signature: signature({
            outputs: { added: ["number"], removed: ["string"], modified: [] },
          }),
        },
        { signature: sig({ outputs: ["number"] }) },
      ),
    "- returns    string\n+ returns    number",
    ["api"],
  ],
  [
    "a thrown type",
    (flags) =>
      changed(
        functionWith({}),
        {
          ...flags,
          signature: signature({ throws: { added: ["RangeError"], removed: [], modified: [] } }),
        },
        { signature: sig({ throws: ["RangeError"] }) },
      ),
    "+ throws     RangeError",
    ["api"],
  ],
  [
    "an input",
    (flags) => {
      const limit = { name: "limit", type: "number" }
      return changed(
        functionWith({}),
        { ...flags, signature: signature({ inputs: { ...none(), added: [limit] } }) },
        { signature: sig({ inputs: [limit] }) },
      )
    },
    "+ param      limit: number",
    ["api", "syntax"],
  ],
  [
    "async",
    (flags) =>
      changed(
        functionWith({}),
        { ...flags, signature: signature({ asyncChanged: true }) },
        { signature: sig({ async: true }) },
      ),
    "+ async\n",
    ["api"],
  ],
  [
    "a generator",
    (flags) =>
      changed(
        functionWith({}),
        { ...flags, signature: signature({ generatorChanged: true }) },
        { signature: sig({ generator: true }) },
      ),
    "+ generator\n",
    ["api"],
  ],
  [
    "a type parameter",
    (flags) =>
      changed(
        functionWith({}),
        { ...flags, signature: signature({ typeParametersChanged: true }) },
        { signature: sig({ typeParameters: ["T"] }) },
      ),
    "+ generics   <T>",
    ["api"],
  ],
  [
    "a decorator",
    (flags) => {
      const guard = decorator({ name: "UseGuards", raw: "UseGuards(A)", arguments: ["A"] })
      return changed(
        f,
        { ...flags, decorators: { ...none(), added: [guard] } },
        { decorators: [guard] },
      )
    },
    "+ decorator  @UseGuards(A)",
    ["api"],
  ],
  [
    "an export name",
    (flags) => changed(f, { ...flags, exportedAs: { ...none(), added: ["DELETE"] } }),
    "+ export     DELETE",
    ["api"],
  ],
  [
    "a middleware",
    (flags) =>
      changed(
        f,
        { ...flags, middleware: { added: ["requireAdmin"], removed: [], reordered: false } },
        { middleware: ["requireAdmin"] },
      ),
    "+ middleware requireAdmin",
    ["logic", "syntax"],
  ],
  [
    "a rule",
    (flags) => {
      const guard = rule({ type: "try", line: 2 })
      return changed(f, { ...flags, rules: { ...none(), added: [guard] } }, { rules: [guard] })
    },
    "+ try  L2",
    ["logic", "syntax"],
  ],
  [
    "an effect the body calls",
    (flags) => {
      const payment = effect({ ...PAYMENT, line: 2 })
      return effectsChange([], [payment], { added: [payment] }, flags)
    },
    "+ effect     db.write prisma.payment.create  L2",
    ["logic", "syntax"],
  ],
  [
    "an effect propagated from a callee",
    (flags) => {
      const payment = effect({ ...PAYMENT, ...fromCallee })
      return effectsChange([], [payment], { added: [payment] }, flags)
    },
    "+ effect     db.write prisma.payment.create  via charge",
    ["logic"],
  ],
  [
    "an effect propagated to a target the body's effects already name",
    (flags) => {
      const own = effect({ ...PAYMENT, line: 2 })
      const payment = effect({ ...PAYMENT, ...fromCallee })
      return effectsChange([own], [own, payment], { added: [payment] }, flags)
    },
    "+ effect     db.write prisma.payment.create  via charge",
    [],
  ],
  [
    "an effect's confidence",
    (flags) => {
      const payment = effect({ ...PAYMENT, line: 2, confidence: "medium" })
      return effectsChange(
        [effect({ ...PAYMENT, line: 2 })],
        [payment],
        { modified: [payment] },
        flags,
      )
    },
    "+ effect     db.write prisma.payment.create  L2 [effects-prisma] ⚠ medium",
    [],
  ],
  [
    "the endpoint an effect's request asks for",
    (flags) => {
      const sent = (method: string) =>
        effect({
          ...FETCH,
          line: 2,
          request: { protocol: "http", method, path: "/api/invoices/*" },
        })
      return effectsChange([sent("POST")], [sent("DELETE")], { modified: [sent("DELETE")] }, flags)
    },
    "+ effect     network.http fetch → HTTP DELETE /api/invoices/*  L2 [effects-fetch]",
    ["logic", "syntax"],
  ],
  [
    "an effect's id",
    (flags) => {
      const [was, now] = [
        effect({ ...PAYMENT, line: 2 }),
        effect({ ...PAYMENT, id: "db.read", line: 2 }),
      ]
      return effectsChange([was], [now], { added: [now], removed: [was] }, flags)
    },
    "+ effect     db.read prisma.payment.create  L2",
    [],
  ],
  [
    "the order of the body's effects",
    (flags) => {
      const order = (first: typeof PAYMENT, second: typeof PAYMENT) => [
        effect({ ...first, line: 2 }),
        effect({ ...second, line: 3 }),
      ]
      return effectsChange(order(PAYMENT, AUDIT), order(AUDIT, PAYMENT), {}, flags, {
        effectsReordered: true,
      })
    },
    "  # order",
    ["logic", "syntax"],
  ],
  [
    "a call",
    (flags) => {
      const audit = call({ target: "audit", line: 2 })
      return changed(f, { ...flags, calls: { ...none(), added: [audit] } }, { calls: [audit] })
    },
    "+ calls      audit  # unresolved",
    ["syntax"],
  ],
  [
    "what a call resolves to",
    (flags) => {
      const audit = call({ target: "audit", line: 2, resolved: "ts:src/b.ts#audit" })
      return changed(
        makeSymbol({ ...f, calls: [call({ target: "audit", line: 2 })] }),
        { ...flags, calls: { ...none(), modified: [audit] } },
        { calls: [audit] },
      )
    },
    "+ call       audit  # resolves to audit",
    [],
  ],
  [
    "a component",
    (flags) => changed(f, { ...flags, componentChanged: true }, { component: componentId("core") }),
    "+ component  core",
    [],
  ],
  [
    "a visibility",
    (flags) => changed(f, { ...flags, visibilityChanged: true }, { visibility: "internal" }),
    "- visibility public\n+ visibility internal",
    ["api"],
  ],
  [
    "a confidence",
    (flags) => changed(f, { ...flags, confidenceChanged: true }, { confidence: "medium" }),
    "- confidence high\n+ confidence medium",
    [],
  ],
]

describe("the note under a fingerprint flag no line explains", () => {
  it.each<[string, Partial<SymbolDelta>, string[]]>([
    ["a logic change", { logicChanged: true }, ["logic"]],
    ["an API change", { apiChanged: true }, ["API"]],
    ["an API and logic change", { apiChanged: true, logicChanged: true }, ["API", "logic"]],
    [
      "a change on every axis",
      { apiChanged: true, logicChanged: true, syntaxChanged: true },
      ["API", "logic", "syntax"],
    ],
  ])("names each axis of %s that carries no field-level detail", (_, flags, sides) => {
    const md = projectChanges([changed(f, flags)])
    expect(md).toContain(sides.map(note).join("\n"))
    expect(md.match(/fingerprint changed/g)).toHaveLength(sides.length)
  })

  it.each(
    ROWS.flatMap(([label, change, row, explains]) =>
      AXES.map(([axis, flag, side]) => ({
        label,
        change,
        row,
        flag,
        side,
        explained: explains.includes(axis),
      })),
    ),
  )("reads $label beside the $side flag alone, explained: $explained", (each) => {
    // A change on the syntax axis alone is listed without its body outside Confidence changes.
    const shown = each.flag === "syntaxChanged" ? { confidenceChanged: true } : {}
    const md = projectChanges([each.change({ [each.flag]: true, ...shown })])
    expect(md).toContain(each.row)
    expect(AXES.map(([, , side]) => side).filter((side) => md.includes(note(side)))).toEqual(
      each.explained ? [] : [each.side],
    )
  })

  it("names a syntax-only moved+changed entry, which no other section renders", () => {
    const md = projectChanges([
      movedChanged(f, makeSymbol({ id: "ts:src/b.ts#f", name: "f" }), { syntaxChanged: true }),
    ])
    expect(md).toContain(`\`\`\`diff\n${note("syntax")}\n`)
  })

  it.each([
    ["parseAmount", "readAmount"],
    ["Repo.save", "Repo.persist"],
    ["C::Inner.g", "C::Inner.h"],
  ])("gives way to name lines whose last segment changed, %s to %s", (from, to) => {
    const md = projectChanges([renamedPair(from, "src/a.ts", to, "src/a.ts")])
    expect(md).toContain(`- name       ${from}\n+ name       ${to}\n`)
    expect(md).not.toContain("no field-level detail")
  })

  it.each([
    ["a new owner", "Repo.save", "UserRepo.save"],
    ["a new owner", "Repo::save", "UserRepo::save"],
    ["a new owner", "A.B.save", "A.C.save"],
    ["a new owner", "C::Inner.g", "C::Outer.g"],
    ["a new separator", "Repo.save", "Repo::save"],
  ])("does not count %s as explaining the API flag, %s to %s", (_, from, to) => {
    const md = projectChanges([renamedPair(from, "src/a.ts", to, "src/a.ts")])
    expect(md).toContain(`- name       ${from}\n+ name       ${to}\n`)
    expect(md).toContain(note("API"))
  })

  it("stays beside an owner rename of the name a namespace member is exported under", () => {
    const md = projectChanges([
      renamedPair("Repo.save", "src/a.ts", "UserRepo.save", "src/a.ts", {
        syntaxChanged: true,
        exportedAs: { added: ["UserRepo.save"], removed: ["Repo.save"], modified: [] },
      }),
    ])
    expect(md).not.toMatch(/^[-+] export /m)
    expect(md).toContain(note("syntax"))
  })

  it("is not written for a change no fingerprint flag records", () => {
    const md = projectChanges([changed(f, { confidenceChanged: true }, { confidence: "low" })])
    expect(md).toContain("- confidence high\n+ confidence low")
    expect(md).not.toContain("no field-level detail")
  })
})

describe("the lines of a Symbol whose kind and extKind changed", () => {
  it("sit after the name lines and before the signature lines", () => {
    const before = makeSymbol({
      id: "ts:src/a.ts#parseAmount",
      name: "parseAmount",
      extKind: "framework:react:component",
      signature: sig({ outputs: ["string"] }),
    })
    const after: IRSymbol = {
      ...makeSymbol({ id: "ts:src/a.ts#ReadAmount", name: "ReadAmount", kind: "class" }),
      signature: sig({ outputs: ["number"] }),
    }
    const md = projectChanges([
      movedChanged(before, after, {
        apiChanged: true,
        signature: signature({ outputs: { added: ["number"], removed: ["string"], modified: [] } }),
      }),
    ])
    expect(md).toContain(
      [
        "```diff",
        "- name       parseAmount",
        "+ name       ReadAmount",
        "- kind       function",
        "+ kind       class",
        "- extKind    framework:react:component",
        "- returns    string",
        "+ returns    number",
        "```",
      ].join("\n"),
    )
  })
})
