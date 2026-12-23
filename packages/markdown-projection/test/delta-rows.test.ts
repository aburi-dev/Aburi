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
  Symbol as IRSymbol,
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

type SymbolArrays = Parameters<typeof namedSymbol>[1]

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

describe("a modified element's row beside the base element the diff paired it with", () => {
  const userCreate = (overrides: Partial<Parameters<typeof effect>[0]> = {}) =>
    effect({ id: "db.write", target: "prisma.user.create", plugin: "effects-prisma", ...overrides })
  const loop = (line: number, loopKind: "for" | "while" | "do") =>
    rule({ type: "loop", line, loopKind })
  const guard = (line: number, condition: string) => rule({ type: "guard", line, condition })

  type Case = [string, SymbolArrays, Partial<IRSymbol>, Partial<SymbolDelta>, string]

  it.each<Case>([
    [
      "a loop's old kind before its new one",
      { rules: [loop(3, "for")] },
      { rules: [loop(3, "while")] },
      { rules: { ...none(), modified: [loop(3, "while")] } },
      "- loop       (for)  base L3\n+ loop       (while)  L3\n",
    ],
    [
      "the old kind of a loop that moved, each side at its own line",
      { rules: [loop(3, "for")] },
      { rules: [loop(4, "while")] },
      { rules: { ...none(), modified: [loop(4, "while")] } },
      "- loop       (for)  base L3\n+ loop       (while)  L4\n",
    ],
    [
      "a loop's header beside a base loop an earlier version wrote with none",
      { rules: [loop(3, "while")] },
      { rules: [rule({ type: "loop", line: 3, loopKind: "while", condition: "q.size > 0" })] },
      {
        rules: {
          ...none(),
          modified: [rule({ type: "loop", line: 3, loopKind: "while", condition: "q.size > 0" })],
        },
      },
      "- loop       (while)  base L3\n+ loop       q.size > 0 (while)  L3\n",
    ],
    [
      "a guard's old condition before its new one",
      { rules: [guard(4, "!data.name")] },
      { rules: [guard(4, "!data.name || data.name.length > 64")] },
      { rules: { ...none(), modified: [guard(4, "!data.name || data.name.length > 64")] } },
      "- guard      !data.name  base L4\n+ guard      !data.name || data.name.length > 64  L4\n",
    ],
    [
      "what a throw threw before",
      { rules: [rule({ type: "throw", line: 5, what: "new NotFound()" })] },
      { rules: [rule({ type: "throw", line: 5, what: "new Gone()" })] },
      { rules: { ...none(), modified: [rule({ type: "throw", line: 5, what: "new Gone()" })] } },
      "- throw      new NotFound()  base L5\n+ throw      new Gone()  L5\n",
    ],
    [
      "what a return returned before",
      { rules: [rule({ type: "return", line: 7, expr: "user" })] },
      { rules: [rule({ type: "return", line: 7, expr: "{ ...user, id }" })] },
      {
        rules: {
          ...none(),
          modified: [rule({ type: "return", line: 7, expr: "{ ...user, id }" })],
        },
      },
      "- return     user  base L7\n+ return     { ...user, id }  L7\n",
    ],
    [
      "the value a return no longer returns",
      { rules: [rule({ type: "return", line: 7, expr: "user" })] },
      { rules: [rule({ type: "return", line: 7 })] },
      { rules: { ...none(), modified: [rule({ type: "return", line: 7 })] } },
      "- return     user  base L7\n+ return  L7\n",
    ],
    [
      "an effect's old confidence after its new badge",
      { effects: [userCreate({ line: 5 })] },
      { effects: [userCreate({ line: 5, confidence: "medium" })] },
      { effects: { ...none(), modified: [userCreate({ line: 5, confidence: "medium" })] } },
      "- effect     db.write prisma.user.create  base L5 [effects-prisma]\n+ effect     db.write prisma.user.create  L5 [effects-prisma] ⚠ medium\n",
    ],
    [
      "the badge an effect lost when its confidence rose",
      { effects: [userCreate({ line: 5, confidence: "medium" })] },
      { effects: [userCreate({ line: 5 })] },
      { effects: { ...none(), modified: [userCreate({ line: 5 })] } },
      "- effect     db.write prisma.user.create  base L5 [effects-prisma] ⚠ medium\n+ effect     db.write prisma.user.create  L5 [effects-prisma]\n",
    ],
    [
      "an effect's old plugin before its new one",
      { effects: [userCreate({ line: 5, plugin: "effects-drizzle" })] },
      { effects: [userCreate({ line: 5 })] },
      { effects: { ...none(), modified: [userCreate({ line: 5 })] } },
      "- effect     db.write prisma.user.create  base L5 [effects-drizzle]\n+ effect     db.write prisma.user.create  L5 [effects-prisma]\n",
    ],
    [
      "the endpoint a request asked for before",
      { effects: [httpRequestEffect(3)] },
      { effects: [httpRequestEffect(3, { method: "DELETE" })] },
      { effects: { ...none(), modified: [httpRequestEffect(3, { method: "DELETE" })] } },
      "- effect     network.http fetch → HTTP POST /api/invoices/*  base L3 [effects-fetch]\n+ effect     network.http fetch → HTTP DELETE /api/invoices/*  L3 [effects-fetch]\n",
    ],
    [
      "the endpoint of the request that changed, beside another on the same target that kept its own",
      { effects: [httpRequestEffect(3, { path: "/a" }), httpRequestEffect(4, { path: "/b" })] },
      {
        effects: [
          httpRequestEffect(3, { path: "/a" }),
          httpRequestEffect(4, { method: "DELETE", path: "/b" }),
        ],
      },
      {
        effects: {
          ...none(),
          modified: [httpRequestEffect(4, { method: "DELETE", path: "/b" })],
        },
      },
      "- effect     network.http fetch → HTTP POST /b  base L4 [effects-fetch]\n+ effect     network.http fetch → HTTP DELETE /b  L4 [effects-fetch]\n",
    ],
    [
      "the plugin a head effect without one had",
      { effects: [userCreate({ line: 5 })] },
      { effects: [lacking(userCreate({ line: 5 }), "plugin")] },
      { effects: { ...none(), modified: [lacking(userCreate({ line: 5 }), "plugin")] } },
      "- effect     db.write prisma.user.create  base L5 [effects-prisma]\n+ effect     db.write prisma.user.create  L5\n",
    ],
    [
      "a propagated effect's old sources before its new ones",
      { effects: [userCreate({ propagated: true, derivedFrom: ["ts:src/a.ts#a"] })] },
      {
        effects: [
          userCreate({ propagated: true, derivedFrom: ["ts:src/a.ts#a", "ts:src/b.ts#b"] }),
        ],
      },
      {
        effects: {
          ...none(),
          modified: [
            userCreate({ propagated: true, derivedFrom: ["ts:src/a.ts#a", "ts:src/b.ts#b"] }),
          ],
        },
      },
      "- effect     db.write prisma.user.create  via a [effects-prisma]\n+ effect     db.write prisma.user.create  via a, b [effects-prisma]\n",
    ],
    [
      "the line of a local effect that is now propagated",
      { effects: [userCreate({ line: 5 })] },
      { effects: [userCreate({ propagated: true, derivedFrom: ["ts:src/a.ts#a"] })] },
      {
        effects: {
          ...none(),
          modified: [userCreate({ propagated: true, derivedFrom: ["ts:src/a.ts#a"] })],
        },
      },
      "- effect     db.write prisma.user.create  base L5 [effects-prisma]\n+ effect     db.write prisma.user.create  via a [effects-prisma]\n",
    ],
    [
      "a call's old resolution before its new one",
      {
        calls: [call({ target: "useInvoices", line: 15, resolved: "ts:src/hooks.ts#useInvoices" })],
      },
      { calls: [call({ target: "useInvoices", line: 15 })] },
      { calls: { ...none(), modified: [call({ target: "useInvoices", line: 15 })] } },
      "- call       useInvoices  # resolves to useInvoices\n+ call       useInvoices  # unresolved\n",
    ],
    [
      "a decorator's old arguments, each side as written",
      {
        decorators: [
          decorator({ name: "UseGuards", raw: "UseGuards(AuthGuard)", arguments: ["AuthGuard"] }),
        ],
      },
      {
        decorators: [
          decorator({
            name: "UseGuards",
            raw: "UseGuards(AuthGuard, RoleGuard)",
            arguments: ["AuthGuard", "RoleGuard"],
          }),
        ],
      },
      {
        decorators: {
          ...none(),
          modified: [
            decorator({
              name: "UseGuards",
              raw: "UseGuards(AuthGuard, RoleGuard)",
              arguments: ["AuthGuard", "RoleGuard"],
            }),
          ],
        },
      },
      "- decorator  @UseGuards(AuthGuard)\n+ decorator  @UseGuards(AuthGuard, RoleGuard)\n",
    ],
    [
      "a decorator's old receiver",
      { decorators: [decorator({ name: "Post", qualifier: "nest" })] },
      { decorators: [decorator({ name: "Post" })] },
      { decorators: { ...none(), modified: [decorator({ name: "Post" })] } },
      "- decorator  @nest.Post()\n+ decorator  @Post()\n",
    ],
    [
      "an input's old type before its new one",
      { signature: sig({ inputs: [{ name: "id", type: "string" }] }) },
      { signature: sig({ inputs: [{ name: "id", type: "number" }] }) },
      {
        signature: signature({ inputs: { ...none(), modified: [{ name: "id", type: "number" }] } }),
      },
      "- param      id: string\n+ param      id: number\n",
    ],
    [
      "an input that turned optional",
      {
        signature: sig({
          inputs: [
            { name: "id", type: "string" },
            { name: "limit", type: "number" },
          ],
        }),
      },
      {
        signature: sig({
          inputs: [
            { name: "id", type: "string" },
            { name: "limit", type: "number", optional: true },
          ],
        }),
      },
      {
        signature: signature({
          inputs: { ...none(), modified: [{ name: "limit", type: "number", optional: true }] },
        }),
      },
      "- param      limit: number\n+ param      limit?: number\n",
    ],
    [
      "a parameter property whose accessibility and injection token changed",
      {
        signature: sig({
          inputs: [{ name: "s", type: "S", modifiers: ["private"], decorators: ["Inject(A)"] }],
        }),
      },
      {
        signature: sig({
          inputs: [{ name: "s", type: "S", modifiers: ["public"], decorators: ["Inject(B)"] }],
        }),
      },
      {
        signature: signature({
          inputs: {
            ...none(),
            modified: [{ name: "s", type: "S", modifiers: ["public"], decorators: ["Inject(B)"] }],
          },
        }),
      },
      "- param      @Inject(A) private s: S\n+ param      @Inject(B) public s: S\n",
    ],
    [
      "the loop it replaced, beside a removed loop of another kind",
      { rules: [loop(3, "for"), loop(7, "do")] },
      { rules: [loop(5, "while")] },
      { rules: { added: [], removed: [loop(7, "do")], modified: [loop(5, "while")] } },
      "- loop       (for)  base L3\n+ loop       (while)  L5\n",
    ],
    [
      "the effect it replaced, beside a removed effect",
      {
        effects: [
          userCreate({ line: 3, plugin: "effects-drizzle" }),
          userCreate({ line: 9, plugin: "effects-drizzle", confidence: "low" }),
        ],
      },
      { effects: [userCreate({ line: 5, confidence: "medium" })] },
      {
        effects: {
          added: [],
          removed: [userCreate({ line: 9, plugin: "effects-drizzle", confidence: "low" })],
          modified: [userCreate({ line: 5, confidence: "medium" })],
        },
      },
      "- effect     db.write prisma.user.create  base L3 [effects-drizzle]\n+ effect     db.write prisma.user.create  L5 [effects-prisma] ⚠ medium\n",
    ],
    [
      "an effect's old confidence, beside an unchanged effect of another plugin",
      {
        effects: [
          userCreate({ line: 3, confidence: "low" }),
          userCreate({ line: 9, plugin: "effects-drizzle", confidence: "medium" }),
        ],
      },
      {
        effects: [
          userCreate({ line: 5, confidence: "medium" }),
          userCreate({ line: 9, plugin: "effects-drizzle", confidence: "medium" }),
        ],
      },
      { effects: { ...none(), modified: [userCreate({ line: 5, confidence: "medium" })] } },
      "- effect     db.write prisma.user.create  base L3 [effects-prisma] ⚠ low\n+ effect     db.write prisma.user.create  L5 [effects-prisma] ⚠ medium\n",
    ],
    [
      "a guard's old condition, beside an unchanged guard that had the same one",
      { rules: [guard(3, "a"), guard(10, "a")] },
      { rules: [guard(3, "a"), guard(10, "c")] },
      { rules: { ...none(), modified: [guard(10, "c")] } },
      "- guard      a\n+ guard      c  L10\n",
    ],
    [
      "an effect's old confidence, not that of the base effect equal to it that another took, and no base for one whose candidates disagree",
      {
        effects: [
          userCreate({ line: 1 }),
          userCreate({ line: 2, confidence: "medium" }),
          userCreate({ line: 3, confidence: "low" }),
        ],
      },
      {
        effects: [
          userCreate({ line: 1, plugin: "effects-drizzle" }),
          userCreate({ line: 2, confidence: "medium" }),
          userCreate({ line: 3 }),
        ],
      },
      {
        effects: {
          ...none(),
          modified: [userCreate({ line: 1, plugin: "effects-drizzle" }), userCreate({ line: 3 })],
        },
      },
      "+ effect     db.write prisma.user.create  L1 [effects-drizzle]  # changed\n- effect     db.write prisma.user.create  base L3 [effects-prisma] ⚠ low\n+ effect     db.write prisma.user.create  L3 [effects-prisma]\n",
    ],
  ])("writes %s", (_, before, after, flags, row) => {
    expect(renderDelta(flags, before, after)).toContain(row)
  })

  it.each<Case>([
    [
      "a derivedBy, which the diff does not compare, though the base keeps its own line",
      { effects: [userCreate({ line: 9, derivedBy: "convention:a" })] },
      { effects: [userCreate({ line: 5, derivedBy: "convention:b", confidence: "medium" })] },
      {
        effects: {
          ...none(),
          modified: [userCreate({ line: 5, derivedBy: "convention:b", confidence: "medium" })],
        },
      },
      "- effect     db.write prisma.user.create  base L9 [effects-prisma]\n+ effect     db.write prisma.user.create  L5 [effects-prisma] ⚠ medium\n",
    ],
    [
      "a base element equal to the head one, which an unchanged element was paired with",
      { rules: [loop(3, "for"), loop(8, "while")] },
      { rules: [loop(3, "while"), loop(8, "while")] },
      { rules: { ...none(), modified: [loop(3, "while")] } },
      "- loop       (for)  base L3\n+ loop       (while)  L3\n",
    ],
    [
      "a base element under another key",
      {
        effects: [
          userCreate({ line: 5 }),
          userCreate({
            target: "prisma.post.create",
            line: 6,
            plugin: "effects-drizzle",
            confidence: "low",
          }),
        ],
      },
      {
        effects: [
          userCreate({ line: 5, confidence: "medium" }),
          userCreate({
            target: "prisma.post.create",
            line: 6,
            plugin: "effects-drizzle",
            confidence: "low",
          }),
        ],
      },
      { effects: { ...none(), modified: [userCreate({ line: 5, confidence: "medium" })] } },
      "- effect     db.write prisma.user.create  base L5 [effects-prisma]\n+ effect     db.write prisma.user.create  L5 [effects-prisma] ⚠ medium\n",
    ],
    [
      "a base effect with no confidence, which no unchanged effect at high equals, as written",
      { effects: [userCreate({ line: 3 }), lacking(userCreate({ line: 9 }), "confidence")] },
      { effects: [userCreate({ line: 3 }), userCreate({ line: 9, confidence: "low" })] },
      { effects: { ...none(), modified: [userCreate({ line: 9, confidence: "low" })] } },
      "- effect     db.write prisma.user.create  base L9 [effects-prisma]\n+ effect     db.write prisma.user.create  L9 [effects-prisma] ⚠ low\n",
    ],
    [
      "a base Symbol holding an effect it cannot read, which either could have been paired with",
      {
        effects: [
          userCreate({ propagated: true, derivedFrom: [] }),
          userCreate({ line: 9, plugin: "effects-drizzle", confidence: "low" }),
        ],
      },
      {
        effects: [
          userCreate({ line: 5, confidence: "medium" }),
          userCreate({ line: 9, confidence: "low" }),
        ],
      },
      {
        effects: {
          ...none(),
          modified: [
            userCreate({ line: 5, confidence: "medium" }),
            userCreate({ line: 9, confidence: "low" }),
          ],
        },
      },
      "+ effect     db.write prisma.user.create  L5 [effects-prisma] ⚠ medium  # changed\n+ effect     db.write prisma.user.create  L9 [effects-prisma] ⚠ low  # changed\n",
    ],
  ])("sets the base beside the head, or not, for %s", (_, before, after, flags, row) => {
    expect(renderDelta(flags, before, after)).toContain(row)
  })

  it.each<Case>([
    [
      "two edited guards whose old conditions differ",
      { rules: [guard(3, "a"), guard(10, "b")] },
      { rules: [guard(3, "c"), guard(10, "d")] },
      { rules: { ...none(), modified: [guard(3, "c"), guard(10, "d")] } },
      "+ guard      c  L3  # changed\n+ guard      d  L10  # changed\n",
    ],
    [
      "two edited effects, on a field one of their bases shares with it or the two disagree on",
      {
        effects: [
          userCreate({ line: 3, confidence: "low" }),
          userCreate({ line: 9, plugin: "effects-drizzle", confidence: "medium" }),
        ],
      },
      {
        effects: [
          userCreate({ line: 5, confidence: "medium" }),
          userCreate({ line: 9, plugin: "effects-drizzle" }),
        ],
      },
      {
        effects: {
          ...none(),
          modified: [
            userCreate({ line: 5, confidence: "medium" }),
            userCreate({ line: 9, plugin: "effects-drizzle" }),
          ],
        },
      },
      "+ effect     db.write prisma.user.create  L5 [effects-prisma] ⚠ medium  # changed\n+ effect     db.write prisma.user.create  L9 [effects-drizzle]  # changed\n",
    ],
    [
      "no line for two base effects alike but for their line, one paired with an unchanged effect",
      { effects: [userCreate({ line: 3 }), userCreate({ line: 9 })] },
      {
        effects: [
          userCreate({ line: 3 }),
          userCreate({ propagated: true, derivedFrom: ["ts:src/a.ts#a"] }),
        ],
      },
      {
        effects: {
          ...none(),
          modified: [userCreate({ propagated: true, derivedFrom: ["ts:src/a.ts#a"] })],
        },
      },
      "- effect     db.write prisma.user.create [effects-prisma]\n+ effect     db.write prisma.user.create  via a [effects-prisma]\n",
    ],
    [
      "a decorator whose arguments changed only in their line breaks",
      {
        decorators: [
          decorator({
            name: "Get",
            raw: 'Get({\n  path: "/x"\n})',
            arguments: ['{\n  path: "/x"\n}'],
          }),
        ],
      },
      {
        decorators: [
          decorator({ name: "Get", raw: 'Get({ path: "/x" })', arguments: ['{ path: "/x" }'] }),
        ],
      },
      {
        decorators: {
          ...none(),
          modified: [
            decorator({ name: "Get", raw: 'Get({ path: "/x" })', arguments: ['{ path: "/x" }'] }),
          ],
        },
      },
      '+ decorator  @Get({ path: "/x" })  # changed\n',
    ],
    [
      "a guard whose condition changed only in its line breaks, on the line it had",
      { rules: [guard(3, "a &&\n  b")] },
      { rules: [guard(3, "a && b")] },
      { rules: { ...none(), modified: [guard(3, "a && b")] } },
      "+ guard      a && b  L3  # changed\n",
    ],
  ])("writes the head line alone, marked changed, for %s", (_, before, after, flags, row) => {
    expect(renderDelta(flags, before, after)).toContain(row)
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
