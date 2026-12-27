import {
  call,
  changed,
  componentId,
  decorator,
  effect,
  httpRequestEffect,
  rule,
  sectionOf,
  sig,
} from "@aburi/test-support"
import type {
  ArrayDelta,
  Effect,
  RuleMove,
  Signature,
  SignatureDelta,
  SymbolDelta,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  LONG_CONDITION,
  namedSymbol,
  none,
  projectChanges,
  renamedPair,
  renderDelta,
  signature,
} from "./fixtures"

const BY_NUMBER = sig({ inputs: [{ name: "id", type: "number" }] })
const BY_DATE = sig({ inputs: [{ name: "id", type: "Date" }] })
const TENANT = { name: "tenant", type: "string" }
const ID = { name: "id", type: "string" }
const LIMIT = { name: "limit", type: "number" }
const WIDE_ID = { name: "id", type: "string | number" }
/** What Go and Rust allow a signature to hold more than once. */
const UNNAMED = { name: "_", type: "string" }
/** A schema-invalid copy of `value` without `key`. */
function lacking<T extends object>(value: T, key: keyof T): T {
  const copy = { ...value }
  Reflect.deleteProperty(copy, key)
  return copy
}

describe("a changed Symbol's signature rows", () => {
  it.each<[string, Partial<SignatureDelta>, string]>([
    [
      "the outputs as before → after",
      { outputs: { added: ["Promise<B>"], removed: ["Promise<A>"], modified: [] } },
      "- returns    Promise<A>\n+ returns    Promise<B>\n",
    ],
    [
      "modified outputs and throws",
      {
        outputs: { ...none(), modified: ["Promise<User>"] },
        throws: { ...none(), modified: ["NotFoundError"] },
      },
      "+ returns    Promise<User>  # changed\n+ throws     NotFoundError  # changed\n",
    ],
    [
      "added and removed throws on rows of their own",
      { throws: { added: ["NotFound"], removed: ["Legacy"], modified: [] } },
      "- throws     Legacy\n+ throws     NotFound\n",
    ],
    [
      "each added and removed input by name and type, not as a count",
      {
        inputs: {
          added: [{ name: "b", type: "number" }],
          removed: [{ name: "a", type: "string" }],
          modified: [],
        },
      },
      "- param      a: string\n+ param      b: number\n",
    ],
    [
      "an added rest input with its `...`",
      { inputs: { ...none(), added: [{ name: "ids", type: "string[]", rest: true }] } },
      "+ param      ...ids: string[]\n",
    ],
    [
      "the parameter and its new type when an input's type changes",
      { inputs: { ...none(), modified: [{ name: "id", type: "number" }] } },
      "+ param      id: number  # changed\n",
    ],
  ])("names %s", (_, overrides, rows) => {
    expect(renderDelta({ signature: signature(overrides) })).toContain(rows)
  })

  it.each<[string, Partial<SignatureDelta>, Signature | null, Signature | null, string]>([
    ["an async toggle", { asyncChanged: true }, sig(), sig({ async: true }), "+ async\n"],
    [
      "a generator toggle",
      { generatorChanged: true },
      sig({ generator: true }),
      sig(),
      "- generator\n",
    ],
    [
      "another way to take the value it is called on",
      { receiverChanged: true },
      sig({ receiver: "&self" }),
      sig({ receiver: "&mut self" }),
      "- receiver   &self\n+ receiver   &mut self\n",
    ],
    [
      "a receiver lost",
      { receiverChanged: true },
      sig({ receiver: "&self" }),
      sig(),
      "- receiver   &self\n",
    ],
    [
      "an async toggle on a Symbol that had no signature",
      { asyncChanged: true },
      null,
      sig({ async: true }),
      "+ async\n",
    ],
    [
      "a generator toggle on a Symbol that has no signature left",
      { generatorChanged: true },
      sig({ generator: true }),
      null,
      "- generator\n",
    ],
    [
      "overloads retyped",
      { overloads: { added: [BY_DATE], removed: [BY_NUMBER], reordered: false } },
      sig({ overloads: [BY_NUMBER] }),
      sig({ overloads: [BY_DATE] }),
      "- overload   (id: number): void\n+ overload   (id: Date): void\n",
    ],
    [
      "overloads in another order",
      { overloads: { added: [], removed: [], reordered: true } },
      sig({ overloads: [BY_NUMBER, BY_DATE] }),
      sig({ overloads: [BY_DATE, BY_NUMBER] }),
      "- overloads  (id: number): void; (id: Date): void  # order\n+ overloads  (id: Date): void; (id: number): void  # order\n",
    ],
    [
      "type parameters gained",
      { typeParametersChanged: true },
      sig(),
      sig({ typeParameters: ["N extends SyntaxNode"] }),
      "+ generics   <N extends SyntaxNode>\n",
    ],
    [
      "type parameters edited",
      { typeParametersChanged: true },
      sig({ typeParameters: ["T"] }),
      sig({ typeParameters: ["T", "U = T"] }),
      "- generics   <T>\n+ generics   <T,U = T>\n",
    ],
    [
      "an input put in front of another, which it shifts",
      { inputs: { ...none(), added: [TENANT] } },
      sig({ inputs: [ID, LIMIT] }),
      sig({ inputs: [TENANT, ID, LIMIT] }),
      "+ param      tenant: string  # before id\n",
    ],
    [
      "an input taken from in front of another, which it shifts",
      { inputs: { ...none(), removed: [ID] } },
      sig({ inputs: [TENANT, ID, LIMIT] }),
      sig({ inputs: [TENANT, LIMIT] }),
      "- param      id: string  # before limit\n",
    ],
    [
      "an input put last, which shifts none",
      { inputs: { ...none(), added: [LIMIT] } },
      sig({ inputs: [ID] }),
      sig({ inputs: [ID, LIMIT] }),
      "+ param      limit: number\n",
    ],
    [
      "an input that took another's place, which shifts none",
      { inputs: { ...none(), added: [TENANT], removed: [ID] } },
      sig({ inputs: [ID, LIMIT] }),
      sig({ inputs: [TENANT, LIMIT] }),
      "- param      id: string\n+ param      tenant: string\n",
    ],
    [
      "an input that moved past another",
      { inputs: { ...none(), added: [ID], removed: [ID] } },
      sig({ inputs: [ID, TENANT, LIMIT] }),
      sig({ inputs: [TENANT, ID, LIMIT] }),
      "- param      id: string  # before tenant\n+ param      id: string\n",
    ],
    [
      "inputs a diff pairs by position alone, each gone and come again",
      { inputs: { ...none(), added: [TENANT, ID], removed: [ID] } },
      sig({ inputs: [ID] }),
      sig({ inputs: [TENANT, ID] }),
      "- param      id: string\n+ param      tenant: string\n+ param      id: string\n",
    ],
    [
      "an input put last that reads like the one ahead of it",
      { inputs: { ...none(), added: [UNNAMED] } },
      sig({ inputs: [UNNAMED] }),
      sig({ inputs: [UNNAMED, UNNAMED] }),
      "+ param      _: string\n",
    ],
    [
      "two inputs that read alike, one put in front of another and one last",
      { inputs: { ...none(), added: [UNNAMED, UNNAMED] } },
      sig({ inputs: [LIMIT] }),
      sig({ inputs: [UNNAMED, LIMIT, UNNAMED] }),
      "+ param      _: string  # before limit\n+ param      _: string\n",
    ],
    [
      "an input put in front of one that was edited",
      { inputs: { ...none(), added: [TENANT], modified: [WIDE_ID], modifiedFrom: [ID] } },
      sig({ inputs: [ID] }),
      sig({ inputs: [TENANT, WIDE_ID] }),
      "+ param      id: string | number\n+ param      tenant: string  # before id\n",
    ],
    [
      "an input put in front of one that was edited, its base not recorded",
      { inputs: { ...none(), added: [TENANT], modified: [WIDE_ID] } },
      sig({ inputs: [ID] }),
      sig({ inputs: [TENANT, WIDE_ID] }),
      "+ param      tenant: string  # before id\n",
    ],
    [
      "an input put in front of one that no argument reaches by position",
      { inputs: { ...none(), added: [TENANT] } },
      sig({ inputs: [ID, { ...LIMIT, keywordOnly: true }] }),
      sig({ inputs: [ID, TENANT, { ...LIMIT, keywordOnly: true }] }),
      "+ param      tenant: string\n",
    ],
  ])("sets the base value before the head one for %s", (_, overrides, before, after, row) => {
    const md = renderDelta(
      { signature: signature(overrides) },
      { signature: before },
      { signature: after },
    )
    expect(md).toContain(row)
  })
})

describe("a changed Symbol's decorator rows", () => {
  it.each<[string, keyof ArrayDelta, Record<string, unknown>, string]>([
    [
      "an added decorator as written",
      "added",
      { name: "Post", raw: "Post('/x')", arguments: ["'/x'"], boundary: false, line: 3 },
      "+ decorator  @Post('/x')",
    ],
    [
      "a removed decorator as written",
      "removed",
      { name: "Legacy", raw: "Legacy()", arguments: [], boundary: false, line: 5 },
      "- decorator  @Legacy()",
    ],
    [
      "a modified decorator with no base to set beside it as written, arguments included",
      "modified",
      { name: "UseGuards", raw: "UseGuards(A,B)", arguments: ["A", "B"], line: 7 },
      "+ decorator  @UseGuards(A,B)  # changed\n",
    ],
    [
      "an added decorator with no raw form by its name and receiver",
      "added",
      { name: "Post", qualifier: "nest", arguments: [], boundary: false, line: 3 },
      "+ decorator  @nest.Post",
    ],
    [
      "a multi-segment receiver whole",
      "added",
      { name: "Post", qualifier: "a.b", arguments: [], line: 7 },
      "+ decorator  @a.b.Post",
    ],
    [
      "an empty receiver as no receiver at all",
      "added",
      { name: "Post", qualifier: "", arguments: [], boundary: false, line: 7 },
      "+ decorator  @Post\n",
    ],
  ])("names %s", (_, bucket, entry, row) => {
    expect(renderDelta({ decorators: { ...none(), [bucket]: [entry] } })).toContain(row)
  })
})

describe("a changed Symbol's export name rows", () => {
  it("names the names gained and lost on lines of their own", () => {
    const md = renderDelta({
      exportedAs: { added: ["DELETE", "PUT"], removed: ["GET"], modified: [] },
    })
    expect(md).toContain("- export     GET\n+ export     DELETE\n+ export     PUT\n")
  })

  it("writes no row when the names did not move", () => {
    expect(renderDelta({ exportedAs: none() })).not.toMatch(/^[-+] export /m)
  })

  const renamedExport = (added: string[], removed: string[]) =>
    projectChanges([
      renamedPair("isAdminUser", "src/a.ts", "canAdministerSite", "src/b.ts", {
        apiChanged: true,
        syntaxChanged: true,
        exportedAs: { added, removed, modified: [] },
      }),
    ])

  it("leaves a rename of the one name a declaration is exported under to the name row", () => {
    const md = renamedExport(["canAdministerSite"], ["isAdminUser"])
    expect(md).toContain("- name       isAdminUser\n+ name       canAdministerSite\n")
    expect(md).not.toMatch(/^[-+] export /m)
  })

  it.each([
    [
      "lost",
      ["canAdministerSite"],
      ["isAdminUser", "isUser"],
      "- export     isAdminUser\n- export     isUser\n+ export     canAdministerSite\n",
    ],
    [
      "gained",
      ["canAdministerSite", "isAdmin"],
      ["isAdminUser"],
      "- export     isAdminUser\n+ export     canAdministerSite\n+ export     isAdmin\n",
    ],
  ])(
    "names every name gained and lost when a rename also %s another",
    (_, added, removed, rows) => {
      expect(renamedExport(added, removed)).toContain(rows)
    },
  )
})

describe("a changed Symbol's rule, effect and call rows", () => {
  it.each<[string, Partial<SymbolDelta>, string]>([
    [
      "an added rule by type, payload and line",
      { rules: { ...none(), added: [{ type: "guard", line: 12, condition: "x > 0" }] } },
      "+ guard      x > 0  L12\n",
    ],
    [
      "a rule with no payload by type and line",
      { rules: { ...none(), removed: [{ type: "try", line: 5 }] } },
      "- try  base L5\n",
    ],
    [
      "an added loop by its kind",
      { rules: { ...none(), added: [rule({ type: "loop", line: 9, loopKind: "do" })] } },
      "+ loop       (do)  L9\n",
    ],
    [
      "a modified loop with no base to set beside it by its new kind",
      { rules: { ...none(), modified: [rule({ type: "loop", line: 3, loopKind: "while" })] } },
      "+ loop       (while)  L3  # changed\n",
    ],
    [
      "a rewritten guard condition",
      {
        rules: {
          ...none(),
          modified: [
            {
              type: "guard",
              line: 3,
              condition: "user.isAdmin && !user.banned",
              what: null,
              expr: null,
              loopKind: null,
            },
          ],
        },
      },
      "+ guard      user.isAdmin && !user.banned  L3  # changed\n",
    ],
    [
      "what a rule's condition was given after it",
      {
        rules: {
          ...none(),
          added: [
            rule({ type: "guard", line: 3, condition: "!a", given: ["a = b || c", "b = d.e"] }),
          ],
        },
      },
      "+ guard      !a given a = b || c; b = d.e  L3\n",
    ],
    [
      "of what a condition was given, what changed alone",
      {
        rules: {
          ...none(),
          modifiedFrom: [
            rule({ type: "guard", line: 3, condition: "a", given: ["a = b", "b = 1"] }),
          ],
          modified: [rule({ type: "guard", line: 3, condition: "a", given: ["a = b", "b = 2"] })],
        },
      },
      "- guard      a given b = 1  base L3\n+ guard      a given b = 2  L3\n",
    ],
    [
      "a condition too long for a code span inline all the same",
      { rules: { ...none(), added: [{ type: "guard", line: 3, condition: LONG_CONDITION }] } },
      `+ guard      ${LONG_CONDITION}  L3\n`,
    ],
    [
      "an added effect by id, target, line and plugin",
      {
        effects: {
          ...none(),
          added: [
            { id: "db.write", target: "prisma.user.create", line: 42, plugin: "effects-prisma" },
          ],
        },
      },
      "+ effect     db.write prisma.user.create  L42 [effects-prisma]\n",
    ],
    [
      "a removed effect with its confidence badge",
      {
        effects: {
          ...none(),
          removed: [
            effect({
              id: "event.publish",
              target: "bus.emit",
              plugin: "effects-nest",
              line: 3,
              confidence: "medium",
            }),
          ],
        },
      },
      "- effect     event.publish bus.emit  base L3 [effects-nest] ⚠ medium\n",
    ],
    [
      "an effect whose confidence was downgraded, with no base to set beside it, by its badge",
      {
        effects: {
          ...none(),
          modified: [
            {
              id: "db.write",
              target: "prisma.user.create",
              line: 7,
              plugin: "effects-prisma",
              confidence: "low",
              derivedBy: "x",
            },
          ],
        },
      },
      "+ effect     db.write prisma.user.create  L7 [effects-prisma] ⚠ low  # changed\n",
    ],
    [
      "a propagated effect by its direct sources",
      {
        effects: {
          ...none(),
          modified: [
            {
              id: "db.write",
              target: "prisma.user.create",
              plugin: "effects-prisma",
              confidence: "high",
              derivedBy: "effects-plugin:prisma:write",
              propagated: true,
              derivedFrom: ["ts:src/repository.ts#Repository.save"],
            },
          ],
        },
      },
      "+ effect     db.write prisma.user.create  via Repository.save [effects-prisma]  # changed\n",
    ],
    [
      "a removed call by target",
      {
        calls: {
          ...none(),
          removed: [{ target: "helper.doWork", line: 8, resolved: "ts:src/helper.ts#doWork" }],
        },
      },
      "- call       helper.doWork\n",
    ],
    [
      "a call that stopped resolving, with no base to set beside it, by what it resolves to",
      { calls: { ...none(), modified: [{ target: "useInvoices", line: 15, resolved: null }] } },
      "+ call       useInvoices  # now unresolved\n",
    ],
  ])("names %s", (_, flags, rows) => {
    expect(renderDelta(flags)).toContain(rows)
  })
})

describe("a modified element's lines", () => {
  const userCreate = (overrides: Partial<Parameters<typeof effect>[0]> = {}) =>
    effect({ id: "db.write", target: "prisma.user.create", plugin: "effects-prisma", ...overrides })
  const loop = (line: number, loopKind: "for" | "while", condition: string | null = null) =>
    rule({ type: "loop", line, loopKind, condition })
  const guard = (line: number, condition: string) => rule({ type: "guard", line, condition })
  const useInvoices = (resolved: string | null) =>
    call({ target: "useInvoices", line: 15, resolved })
  const useGuards = (...guards: string[]) =>
    decorator({ name: "UseGuards", raw: `UseGuards(${guards.join(", ")})`, arguments: guards })

  type ElementArray = "rules" | "effects" | "calls" | "decorators" | "inputs"

  const modifiedTo = (array: ElementArray, delta: ArrayDelta): Partial<SymbolDelta> =>
    array === "inputs" ? { signature: signature({ inputs: delta }) } : { [array]: delta }

  it.each<[string, ElementArray, base: unknown, head: unknown, string]>([
    [
      "a loop of another kind that moved, each side at its own line",
      "rules",
      loop(3, "for"),
      loop(4, "while"),
      "- loop       (for)  base L3\n+ loop       (while)  L4\n",
    ],
    [
      "a loop whose base an earlier version wrote with no header",
      "rules",
      loop(3, "while"),
      loop(3, "while", "q.size > 0"),
      "- loop       (while)  base L3\n+ loop       q.size > 0 (while)  L3\n",
    ],
    [
      "a guard of another condition",
      "rules",
      guard(4, "!data.name"),
      guard(4, "!data.name || data.name.length > 64"),
      "- guard      !data.name  base L4\n+ guard      !data.name || data.name.length > 64  L4\n",
    ],
    [
      "a throw of another value",
      "rules",
      rule({ type: "throw", line: 5, what: "new NotFound()" }),
      rule({ type: "throw", line: 5, what: "new Gone()" }),
      "- throw      new NotFound()  base L5\n+ throw      new Gone()  L5\n",
    ],
    [
      "a return of another value",
      "rules",
      rule({ type: "return", line: 7, expr: "user" }),
      rule({ type: "return", line: 7, expr: "{ ...user, id }" }),
      "- return     user  base L7\n+ return     { ...user, id }  L7\n",
    ],
    [
      "a return that no longer returns a value",
      "rules",
      rule({ type: "return", line: 7, expr: "user" }),
      rule({ type: "return", line: 7 }),
      "- return     user  base L7\n+ return  L7\n",
    ],
    [
      "an effect whose confidence fell",
      "effects",
      userCreate({ line: 5 }),
      userCreate({ line: 5, confidence: "medium" }),
      "- effect     db.write prisma.user.create  base L5 [effects-prisma]\n+ effect     db.write prisma.user.create  L5 [effects-prisma] ⚠ medium\n",
    ],
    [
      "an effect whose confidence rose",
      "effects",
      userCreate({ line: 5, confidence: "medium" }),
      userCreate({ line: 5 }),
      "- effect     db.write prisma.user.create  base L5 [effects-prisma] ⚠ medium\n+ effect     db.write prisma.user.create  L5 [effects-prisma]\n",
    ],
    [
      "an effect of another plugin",
      "effects",
      userCreate({ line: 5, plugin: "effects-drizzle" }),
      userCreate({ line: 5 }),
      "- effect     db.write prisma.user.create  base L5 [effects-drizzle]\n+ effect     db.write prisma.user.create  L5 [effects-prisma]\n",
    ],
    [
      "an effect that names no plugin any more",
      "effects",
      userCreate({ line: 5 }),
      lacking(userCreate({ line: 5 }), "plugin"),
      "- effect     db.write prisma.user.create  base L5 [effects-prisma]\n+ effect     db.write prisma.user.create  L5\n",
    ],
    [
      "an effect whose request asks for another endpoint",
      "effects",
      httpRequestEffect(3),
      httpRequestEffect(3, { method: "DELETE" }),
      "- effect     network.http fetch → HTTP POST /api/invoices/*  base L3 [effects-fetch]\n+ effect     network.http fetch → HTTP DELETE /api/invoices/*  L3 [effects-fetch]\n",
    ],
    [
      "an effect that lost a clause, the ones both sides hold as an ellipsis",
      "effects",
      userCreate({ line: 5, clauses: ["data.name", "where.id", "where.userId"] }),
      userCreate({ line: 5, clauses: ["data.name", "where.id"] }),
      "- effect     db.write prisma.user.create (…, where.userId)  base L5 [effects-prisma]\n+ effect     db.write prisma.user.create (…)  L5 [effects-prisma]\n",
    ],
    [
      "an effect that lost its last clause",
      "effects",
      userCreate({ line: 5, clauses: ["where"] }),
      userCreate({ line: 5 }),
      "- effect     db.write prisma.user.create (where)  base L5 [effects-prisma]\n+ effect     db.write prisma.user.create  L5 [effects-prisma]\n",
    ],
    [
      "an effect that lost one of two equal clauses",
      "effects",
      userCreate({ line: 5, clauses: ["where", "where"] }),
      userCreate({ line: 5, clauses: ["where"] }),
      "- effect     db.write prisma.user.create (…, where)  base L5 [effects-prisma]\n+ effect     db.write prisma.user.create (…)  L5 [effects-prisma]\n",
    ],
    [
      "an effect whose clauses stayed as its confidence fell",
      "effects",
      userCreate({ line: 5, clauses: ["where"] }),
      userCreate({ line: 5, clauses: ["where"], confidence: "medium" }),
      "- effect     db.write prisma.user.create  base L5 [effects-prisma]\n+ effect     db.write prisma.user.create  L5 [effects-prisma] ⚠ medium\n",
    ],
    [
      "a propagated effect that gained a source",
      "effects",
      userCreate({ propagated: true, derivedFrom: ["ts:src/a.ts#a"] }),
      userCreate({ propagated: true, derivedFrom: ["ts:src/a.ts#a", "ts:src/b.ts#b"] }),
      "- effect     db.write prisma.user.create  via a [effects-prisma]\n+ effect     db.write prisma.user.create  via a, b [effects-prisma]\n",
    ],
    [
      "a local effect that is now propagated",
      "effects",
      userCreate({ line: 5 }),
      userCreate({ propagated: true, derivedFrom: ["ts:src/a.ts#a"] }),
      "- effect     db.write prisma.user.create  base L5 [effects-prisma]\n+ effect     db.write prisma.user.create  via a [effects-prisma]\n",
    ],
    [
      "a call that no longer resolves",
      "calls",
      useInvoices("ts:src/hooks.ts#useInvoices"),
      useInvoices(null),
      "- call       useInvoices  # resolves to useInvoices\n+ call       useInvoices  # unresolved\n",
    ],
    [
      "a decorator of other arguments, each side as written",
      "decorators",
      useGuards("AuthGuard"),
      useGuards("AuthGuard", "RoleGuard"),
      "- decorator  @UseGuards(AuthGuard)\n+ decorator  @UseGuards(AuthGuard, RoleGuard)\n",
    ],
    [
      "a decorator of another receiver",
      "decorators",
      decorator({ name: "Post", qualifier: "nest" }),
      decorator({ name: "Post" }),
      "- decorator  @nest.Post()\n+ decorator  @Post()\n",
    ],
    [
      "an input of another type",
      "inputs",
      { name: "id", type: "string" },
      { name: "id", type: "number" },
      "- param      id: string\n+ param      id: number\n",
    ],
    [
      "an input that turned optional",
      "inputs",
      { name: "limit", type: "number" },
      { name: "limit", type: "number", optional: true },
      "- param      limit: number\n+ param      limit?: number\n",
    ],
    [
      "a parameter property of another accessibility and injection token",
      "inputs",
      { name: "s", type: "S", modifiers: ["private"], decorators: ["Inject(A)"] },
      { name: "s", type: "S", modifiers: ["public"], decorators: ["Inject(B)"] },
      "- param      @Inject(A) private s: S\n+ param      @Inject(B) public s: S\n",
    ],
  ])("write the base element above the head one for %s", (_, array, base, head, lines) => {
    expect(
      renderDelta(modifiedTo(array, { ...none(), modified: [head], modifiedFrom: [base] })),
    ).toContain(lines)
  })

  it("set each of several elements edited at once below the base element it was paired with", () => {
    expect(
      renderDelta({
        rules: {
          ...none(),
          modified: [guard(3, "a <= b"), guard(10, "c <= d")],
          modifiedFrom: [guard(3, "a < b"), guard(9, "c < d")],
        },
      }),
    ).toContain(
      [
        "- guard      a < b  base L3",
        "+ guard      a <= b  L3",
        "- guard      c < d  base L9",
        "+ guard      c <= d  L10",
      ].join("\n"),
    )
  })

  it.each<[string, ElementArray, base: unknown[] | undefined, head: unknown, string]>([
    [
      "a rule of a diff that names no base elements",
      "rules",
      undefined,
      guard(3, "c"),
      "+ guard      c  L3  # changed\n",
    ],
    [
      "an effect of a diff that names no base elements",
      "effects",
      undefined,
      userCreate({ line: 5, confidence: "medium" }),
      "+ effect     db.write prisma.user.create  L5 [effects-prisma] ⚠ medium  # changed\n",
    ],
    [
      "a base effect that cannot be read",
      "effects",
      [userCreate({ propagated: true, derivedFrom: [] })],
      userCreate({ line: 5 }),
      "+ effect     db.write prisma.user.create  L5 [effects-prisma]  # changed\n",
    ],
    [
      "a decorator whose arguments changed only in their line breaks",
      "decorators",
      [
        decorator({
          name: "Get",
          raw: 'Get({\n  path: "/x"\n})',
          arguments: ['{\n  path: "/x"\n}'],
        }),
      ],
      decorator({ name: "Get", raw: 'Get({ path: "/x" })', arguments: ['{ path: "/x" }'] }),
      '+ decorator  @Get({ path: "/x" })  # changed\n',
    ],
    [
      "a guard whose condition changed only in its line breaks, on the line it had",
      "rules",
      [guard(3, "a &&\n  b")],
      guard(3, "a && b"),
      "+ guard      a && b  L3  # changed\n",
    ],
  ])("write the head element alone, marked changed, for %s", (_, array, base, head, lines) => {
    const delta = {
      ...none(),
      modified: [head],
      ...(base === undefined ? {} : { modifiedFrom: base }),
    }
    const block = renderDelta(modifiedTo(array, delta))
    expect(block).toContain(lines)
    expect(block).not.toMatch(/^- /m)
  })
})

describe("a changed Symbol's moved rules", () => {
  const banned = (line: number) => rule({ type: "guard", line, condition: "user.banned" })
  const admin = (line: number) => rule({ type: "guard", line, condition: "user.admin" })

  it("write each rule that moved at its line on either side, after the rules that changed", () => {
    expect(
      renderDelta({
        logicChanged: true,
        syntaxChanged: true,
        rules: { ...none(), added: [rule({ type: "return", line: 9, expr: "null" })] },
        rulesMoved: [{ before: admin(8), after: admin(7) }],
      }),
    ).toContain(
      [
        "+ return     null  L9",
        "- guard      user.admin  base L8  # order",
        "+ guard      user.admin  L7  # order",
      ].join("\n"),
    )
  })

  it("explain a logic change that only reordered them", () => {
    const block = renderDelta({
      logicChanged: true,
      syntaxChanged: true,
      rulesMoved: [{ before: banned(7), after: banned(8) }],
    })
    expect(block).not.toContain("logic fingerprint changed")
    expect(block).not.toContain("syntax fingerprint changed")
  })
})

describe("a changed Symbol's delta entries that cannot be read", () => {
  it.each<[string, Partial<SymbolDelta>, string]>([
    [
      "a decorator with no name",
      { decorators: { ...none(), added: [{ nope: "x" }] } },
      "decorator",
    ],
    ["a rule with no line", { rules: { ...none(), added: [{ type: "guard" }] } }, "+ guard"],
    [
      "a local effect with no line",
      { effects: { ...none(), removed: [{ id: "db.read", target: "t" }] } },
      "- effect",
    ],
    [
      "an effect whose request has no method",
      {
        effects: {
          ...none(),
          added: [
            {
              id: "network.http",
              target: "fetch",
              line: 3,
              request: { protocol: "http", path: "/x" },
            },
          ],
        },
      },
      "+ effect",
    ],
    [
      "a propagated effect with no direct sources",
      {
        effects: {
          ...none(),
          added: [{ id: "db.read", target: "t", propagated: true, derivedFrom: [] }],
        },
      },
      "+ effect",
    ],
    ["a call with no target", { calls: { ...none(), added: [{ line: 3 }] } }, "+ call"],
    [
      "a moved rule with no line on one side",
      {
        rulesMoved: [
          { before: { type: "guard" }, after: { type: "guard", line: 3 } },
          { before: { type: "guard", line: 3 }, after: {} },
        ] as unknown as RuleMove[],
      },
      "guard",
    ],
    ["a move that is no object", { rulesMoved: [null] as unknown as RuleMove[] }, "# order"],
    [
      "a throw that is not a string",
      { signature: signature({ throws: { ...none(), added: [42] } }) },
      "throws",
    ],
    [
      "inputs none of which can be read",
      { signature: signature({ inputs: { ...none(), removed: [{ name: 1 }, "id"] } }) },
      "param",
    ],
  ])("writes no line for %s", (_, flags, label) => {
    const md = renderDelta(flags)
    expect(md).not.toContain(label)
    expect(md).not.toContain("@?")
  })
})

describe("a changed Symbol's middleware lines", () => {
  const route = (middleware: string[]) => (middleware.length === 0 ? {} : { middleware })

  it.each<[string, string[], string[], Partial<SymbolDelta>, string]>([
    [
      "a removed middleware by name",
      ["requireAdmin", "audit"],
      ["audit"],
      { middleware: { added: [], removed: ["requireAdmin"], reordered: false } },
      "- middleware requireAdmin\n",
    ],
    [
      "an added middleware by name",
      [],
      ["rateLimit(…)"],
      { middleware: { added: ["rateLimit(…)"], removed: [], reordered: false } },
      "+ middleware rateLimit(…)\n",
    ],
    [
      "a reorder as the base order, then the head order",
      ["requireAdmin", "audit"],
      ["audit", "requireAdmin"],
      { middleware: { added: [], removed: [], reordered: true } },
      "- middleware requireAdmin, audit  # order\n+ middleware audit, requireAdmin  # order\n",
    ],
  ])("names %s", (_, before, after, flags, row) => {
    const md = renderDelta(
      { apiChanged: false, logicChanged: true, ...flags },
      route(before),
      route(after),
    )
    expect(md).toContain(row)
    expect(md).not.toContain("no field-level detail")
  })

  it("cuts a long name around the option it differs in, and one alone at its start", () => {
    const limited = (max: number) =>
      `limit({ ${Array.from({ length: 40 }, (_, i) => `key${i + 10}: ${i}`).join(", ")}, max: ${max} })`
    const md = renderDelta({
      apiChanged: false,
      logicChanged: true,
      middleware: { added: [limited(500)], removed: [limited(5)], reordered: false },
    })
    const rows = md.split("\n").filter((row) => /^[-+] middleware/.test(row))

    expect(rows).toEqual([
      expect.stringMatching(/^- middleware \.\.\..*max: 5 \}\)$/),
      expect.stringMatching(/^\+ middleware \.\.\..*max: 500 \}\)$/),
    ])
    for (const row of rows) expect(row.length).toBeLessThan(230)
  })

  it("sets the middleware lines after the export lines and before the rule lines", () => {
    const md = renderDelta(
      {
        logicChanged: true,
        exportedAs: { ...none(), added: ["DELETE"] },
        middleware: { added: [], removed: ["requireAdmin"], reordered: false },
        rules: { ...none(), added: [{ type: "guard", line: 12, condition: "x > 0" }] },
      },
      route(["requireAdmin"]),
      route([]),
    )
    expect(md).toContain(
      "+ export     DELETE\n- middleware requireAdmin\n+ guard      x > 0  L12\n",
    )
  })

  it("writes no line for middleware that did not move", () => {
    const md = renderDelta(
      { middleware: { added: [], removed: [], reordered: false } },
      route(["requireAdmin"]),
      route(["requireAdmin"]),
    )
    expect(md).not.toContain("middleware")
  })
})

describe("a changed Symbol's effect order lines", () => {
  const save = effect({ id: "db.write", target: "a.save", plugin: "effects-prisma", line: 2 })
  const emit = effect({
    id: "event.publish",
    target: "events.emit",
    plugin: "effects-nest",
    line: 3,
  })
  const viaCallee = effect({
    id: "db.read",
    target: "repo.find",
    plugin: "effects-prisma",
    propagated: true,
    derivedFrom: ["ts:src/b.ts#b"],
  })

  it("names each side's locally detected effects in order, between the effect buckets and the call rows", () => {
    const md = renderDelta(
      {
        apiChanged: false,
        logicChanged: true,
        effectsReordered: true,
        effects: { ...none(), removed: [viaCallee] },
        calls: { ...none(), added: [call({ target: "go", line: 9 })] },
      },
      { effects: [save, emit, viaCallee] },
      { effects: [emit, save] },
    )

    expect(md).toContain(
      [
        "- effect     db.read repo.find  via b [effects-prisma]",
        "- effects    db.write a.save, event.publish events.emit  # order",
        "+ effects    event.publish events.emit, db.write a.save  # order",
        "+ calls      go  # unresolved",
      ].join("\n"),
    )
  })

  it("tells two calls on one target apart by their clauses where nothing else does", () => {
    const deletes = (clause: string, line: number) =>
      effect({
        id: "db.write",
        target: "prisma.order.delete",
        plugin: "p",
        line,
        clauses: [clause],
      })
    const save = effect({ id: "db.write", target: "a.save", plugin: "p", line: 4 })
    const orderOf = (...effects: [Effect[], Effect[]]) =>
      renderDelta(
        { apiChanged: false, logicChanged: true, effectsReordered: true },
        { effects: effects[0] },
        { effects: effects[1] },
      )

    expect(
      orderOf([deletes("a", 2), deletes("b", 3)], [deletes("b", 2), deletes("a", 3)]),
    ).toContain(
      [
        "- effects    db.write prisma.order.delete (a), db.write prisma.order.delete (b)  # order",
        "+ effects    db.write prisma.order.delete (b), db.write prisma.order.delete (a)  # order",
      ].join("\n"),
    )
    expect(orderOf([deletes("a", 2), save], [save, deletes("a", 5)])).toContain(
      [
        "- effects    db.write prisma.order.delete, db.write a.save  # order",
        "+ effects    db.write a.save, db.write prisma.order.delete  # order",
      ].join("\n"),
    )
  })

  it("tells two requests on one target apart by the endpoint each asks for", () => {
    const post = (path: string, line: number) => httpRequestEffect(line, { path })
    const md = renderDelta(
      { apiChanged: false, logicChanged: true, effectsReordered: true },
      { effects: [post("/a", 2), post("/b", 3)] },
      { effects: [post("/b", 2), post("/a", 3)] },
    )

    expect(md).toContain(
      [
        "- effects    network.http fetch → HTTP POST /a, network.http fetch → HTTP POST /b  # order",
        "+ effects    network.http fetch → HTTP POST /b, network.http fetch → HTTP POST /a  # order",
      ].join("\n"),
    )
    expect(md).not.toContain("no field-level detail")
  })

  it.each([
    ["true", { effectsReordered: true }, true],
    ["false", { effectsReordered: false }, false],
    ["absent, as a diff written before the flag left it", {}, false],
  ])(
    "explains a logic change that has no other detail only when the flag is %s",
    (_label, flags, reordered) => {
      const md = renderDelta(
        { apiChanged: false, logicChanged: true, ...flags },
        { effects: [save, emit] },
        { effects: [emit, save] },
      )

      expect(md.includes("  # order")).toBe(reordered)
      expect(md.includes("logic fingerprint changed; no field-level detail was recorded")).toBe(
        !reordered,
      )
    },
  )
})

describe("a changed Symbol's component, visibility and confidence lines", () => {
  it("sets each base value before the head one, the confidence last", () => {
    const md = projectChanges([
      changed(
        namedSymbol("Foo", { component: "framework-express", visibility: "internal" }),
        {
          apiChanged: true,
          componentChanged: true,
          visibilityChanged: true,
          confidenceChanged: true,
        },
        { component: componentId("core"), visibility: "public", confidence: "low" },
      ),
    ])
    expect(md).toContain(
      "- component  framework-express\n+ component  core\n- visibility internal\n+ visibility public\n- confidence high\n+ confidence low\n",
    )
  })

  it.each<[string, string | null, string | null, string]>([
    ["joined one", null, "billing", "```diff\n+ component  billing\n"],
    ["left every one", "billing", null, "```diff\n- component  billing\n  logic"],
  ])("names no Component for a Symbol that %s", (_, from, to, row) => {
    const md = projectChanges([
      changed(
        namedSymbol("Foo", { component: from }),
        { logicChanged: true, componentChanged: true },
        { component: to === null ? null : componentId(to) },
      ),
    ])
    expect(md).toContain(row)
  })
})

describe("the name lines of a pair whose name changed", () => {
  it.each([
    ["between files", "parseAmount", "src/parse.ts", "readAmount", "src/amount.ts"],
    ["within one file", "convertCurrency", "src/money.ts", "convertCurrencyAmount", "src/money.ts"],
  ])("opens the delta body, on a rename %s", (_, from, fromFile, to, toFile) => {
    const md = projectChanges([renamedPair(from, fromFile, to, toFile)])
    expect(md).toContain(`\`\`\`diff\n- name       ${from}\n+ name       ${to}\n`)
  })

  it("come before the signature lines, in the API entry titled by its new name", () => {
    const md = projectChanges([
      renamedPair("parseAmount", "src/parse.ts", "readAmount", "src/amount.ts", {
        apiChanged: true,
        signature: signature({ outputs: { added: ["number"], removed: ["string"], modified: [] } }),
      }),
    ])
    const rows =
      "```diff\n- name       parseAmount\n+ name       readAmount\n- returns    string\n+ returns    number\n"
    expect(sectionOf(md, "## ⚠ API changes").join("\n")).toContain(
      `### \`readAmount\` *(function)*\n**File**: \`src/amount.ts:1\`\n**Moved**: from \`parseAmount\` in \`src/parse.ts\` to \`readAmount\` in \`src/amount.ts\` (\`logic-fingerprint\`)\n\n${rows}`,
    )
  })
})
