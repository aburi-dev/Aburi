import {
  call,
  componentId,
  decorator,
  effect,
  errorFrom,
  fp,
  httpRequestEffect,
  makeSymbol,
  sig,
  symbolId,
  withShape,
  zeroFp,
} from "@aburi/test-support"
import type {
  ArrayDelta,
  Decorator,
  Effect,
  Symbol as IRSymbol,
  OverloadsDelta,
  ShapeDelta,
  ShapeMember,
  Signature,
  SignatureDelta,
  SymbolDelta,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { computeSymbolDelta, DiffError, MAX_LINE_FUZZ, MIN_LINE_FUZZ } from "../src"
import { diffSymbols } from "./helpers"

function symbolWith(overrides: Partial<IRSymbol>, seed: string): IRSymbol {
  return makeSymbol({ id: "ts:src/a.ts#Foo", name: "Foo", fingerprint: fp(seed), ...overrides })
}

type SignatureInput = Signature["inputs"][number]

const NOTHING = { added: [], removed: [], modified: [] }

describe("lineFuzz", () => {
  const foo = symbolWith({}, "a")

  it.each([
    [-1, "lineFuzz must be within [0, 10]; got -1."],
    [MAX_LINE_FUZZ + 1, "lineFuzz must be within [0, 10]; got 11."],
    [Number.NaN, "lineFuzz must be an integer in [0, 10]; got NaN."],
    [Number.POSITIVE_INFINITY, "lineFuzz must be an integer in [0, 10]; got Infinity."],
    [1.5, "lineFuzz must be an integer in [0, 10]; got 1.5."],
  ])("refuses %s rather than clamping it", async (lineFuzz, message) => {
    expect(
      await errorFrom(DiffError, () => computeSymbolDelta(foo, foo, { lineFuzz })),
    ).toMatchObject({
      code: "invalid-line-fuzz",
      value: String(lineFuzz),
      message,
    })
  })

  it.each([MIN_LINE_FUZZ, MAX_LINE_FUZZ])("accepts the bound %i", (lineFuzz) => {
    expect(() => computeSymbolDelta(foo, foo, { lineFuzz })).not.toThrow()
  })

  it.each([
    ["changed", symbolWith({}, "b")],
    ["left as it was", foo],
  ])("is checked by buildDiff when the only pair %s", async (_, head) => {
    const error = await errorFrom(DiffError, () =>
      diffSymbols([foo], [head], { delta: { lineFuzz: 999 } }),
    )
    expect(error.code).toBe("invalid-line-fuzz")
  })
})

describe("the flags beside the fingerprint axes", () => {
  const base = makeSymbol({ id: "ts:src/a.ts#Foo", name: "Foo", component: "api" })

  it.each<[string, Partial<IRSymbol>, keyof SymbolDelta]>([
    ["component", { component: componentId("shared") }, "componentChanged"],
    ["visibility", { visibility: "private" }, "visibilityChanged"],
    ["confidence", { confidence: "medium" }, "confidenceChanged"],
  ])("records a %s move, and writes false when it did not move", (_, moved, flag) => {
    expect(computeSymbolDelta(base, { ...base, ...moved })[flag]).toBe(true)
    expect(computeSymbolDelta(base, base)[flag]).toBe(false)
  })
})

describe("decorators", () => {
  const decoratorDelta = (base: Decorator[], head: Decorator[]) =>
    computeSymbolDelta(symbolWith({ decorators: base }, "a"), symbolWith({ decorators: head }, "b"))
      .decorators
  const post = (qualifier?: string) =>
    decorator({
      name: "Post",
      ...(qualifier === undefined ? {} : { qualifier }),
      arguments: ['"/x"'],
      line: 3,
    })

  it("reports a changed argument list as modified", () => {
    const before = decorator({ name: "Post", arguments: ["/invoices"], line: 5 })
    const after = decorator({ name: "Post", arguments: ["/invoices/v2"], line: 5 })
    expect(decoratorDelta([before], [after])).toEqual({
      added: [],
      removed: [],
      modified: [after],
      modifiedFrom: [before],
    })
  })

  it("reports a renamed decorator as added + removed", () => {
    const before = decorator({ name: "Get", line: 5 })
    const after = decorator({ name: "Post", line: 5 })
    expect(decoratorDelta([before], [after])).toEqual({
      added: [after],
      removed: [before],
      modified: [],
    })
  })

  it.each([
    ["changed", post("nest"), post("tsed")],
    ["was gained", post(), post("nest")],
    ["was lost", post("nest"), post()],
    ["became multi-segment", post("nest"), post("a.b")],
  ])("reports a receiver that %s as modified, carrying both elements", (_, before, after) => {
    expect(decoratorDelta([before], [after])).toStrictEqual({
      added: [],
      removed: [],
      modified: [after],
      modifiedFrom: [before],
    })
  })

  it("does not compare raw, so a reformat of the same decorator is no change", () => {
    expect(
      decoratorDelta([{ ...post(), raw: 'Post("/x")' }], [{ ...post(), raw: 'Post( "/x" )' }]),
    ).toEqual(NOTHING)
  })

  it("does not compare boundary, which plugins derive rather than read", () => {
    expect(
      decoratorDelta([{ ...post(), boundary: false }], [{ ...post(), boundary: true }]),
    ).toEqual(NOTHING)
  })
})

describe("the names a declaration is exported under", () => {
  const exportedAsDelta = (base: string[], head: string[]) =>
    computeSymbolDelta(symbolWith({ derivedBy: base }, "a"), symbolWith({ derivedBy: head }, "b"))
      .exportedAs

  it.each<[string, string[], string[], { added: string[]; removed: string[] }]>([
    [
      "a name gained",
      ["export-clause:GET"],
      ["export-clause:GET", "export-clause:DELETE"],
      { added: ["DELETE"], removed: [] },
    ],
    [
      "a renamed export",
      ["export-clause:GET"],
      ["export-clause:DELETE"],
      { added: ["DELETE"], removed: ["GET"] },
    ],
    [
      "a default export turned named",
      ["export-default"],
      ["export-keyword"],
      { added: ["Foo"], removed: ["default"] },
    ],
    ["an export dropped", ["export-keyword"], [], { added: [], removed: ["Foo"] }],
  ])("reports %s", (_, base, head, moved) => {
    expect(exportedAsDelta(base, head)).toEqual({ ...moved, modified: [] })
  })

  it.each([
    [
      "the keyword and a clause naming the declaration's own name",
      ["export-keyword"],
      ["export-clause:Foo"],
    ],
    ["nothing", ["export-clause:GET"], ["export-clause:GET"]],
  ])("reports nothing for %s, and still writes the field", (_, base, head) => {
    expect(exportedAsDelta(base, head)).toEqual(NOTHING)
  })
})

describe("effects", () => {
  const local = (overrides: Partial<Effect> = {}) =>
    effect({
      id: "db.write",
      target: "prisma.user.create",
      plugin: "effects-prisma",
      line: 10,
      ...overrides,
    })
  const propagated = (...derivedFrom: string[]) =>
    effect({
      id: "db.write",
      target: "prisma.user.create",
      plugin: "effects-prisma",
      propagated: true,
      derivedFrom,
    })
  const effectDelta = (base: Effect[], head: Effect[]) =>
    computeSymbolDelta(symbolWith({ effects: base }, "a"), symbolWith({ effects: head }, "b"))
      .effects

  it.each<[string, Partial<Effect>]>([
    ["confidence", { confidence: "medium" }],
    ["plugin", { plugin: "effects-drizzle" }],
  ])("reports a changed %s as modified while (id, target) survive", (_, edit) => {
    expect(effectDelta([local()], [local(edit)])).toEqual({
      added: [],
      removed: [],
      modified: [local(edit)],
      modifiedFrom: [local()],
    })
  })

  it("reports an effect that turned propagated as modified", () => {
    const after = propagated("ts:src/repository.ts#Repository.save")
    expect(effectDelta([local()], [after])?.modified).toEqual([after])
  })

  it("reports a propagated effect whose direct source changed as modified", () => {
    const after = propagated("ts:src/b.ts#b")
    expect(effectDelta([propagated("ts:src/a.ts#a")], [after])?.modified).toEqual([after])
  })

  it("compares a propagated effect's direct sources as a set", () => {
    expect(
      effectDelta(
        [propagated("ts:src/a.ts#a", "ts:src/b.ts#b")],
        [propagated("ts:src/b.ts#b", "ts:src/a.ts#a")],
      ),
    ).toEqual(NOTHING)
  })

  it("reads an omitted propagated flag as false", () => {
    expect(effectDelta([local()], [local({ propagated: false })])).toEqual(NOTHING)
  })

  it("does not compare derivedBy, which is evidence text rather than identity", () => {
    expect(
      effectDelta(
        [local({ derivedBy: "convention:prisma-client" })],
        [local({ derivedBy: "convention:prisma-client-v2" })],
      ),
    ).toEqual(NOTHING)
  })

  const fetchEffect = effect({
    id: "network.http",
    target: "fetch",
    plugin: "effects-fetch",
    line: 6,
  })

  it.each<[string, Effect, Effect]>([
    ["whose method changed", httpRequestEffect(6), httpRequestEffect(6, { method: "DELETE" })],
    ["whose path changed", httpRequestEffect(6), httpRequestEffect(6, { path: "/api/archive/*" })],
    ["whose protocol changed", httpRequestEffect(6), httpRequestEffect(6, { protocol: "trpc" })],
    ["read where none was", fetchEffect, httpRequestEffect(6)],
    ["no longer read", httpRequestEffect(6), fetchEffect],
  ])("reports a request %s as modified", (_label, before, after) => {
    expect(effectDelta([before], [after])).toEqual({
      added: [],
      removed: [],
      modified: [after],
      modifiedFrom: [before],
    })
  })

  it.each<[string, Effect, Effect]>([
    [
      "that lost one",
      local({ clauses: ["where.id", "where.userId"] }),
      local({ clauses: ["where.id"] }),
    ],
    [
      "that lost one of two equal ones",
      local({ clauses: ["where", "where"] }),
      local({ clauses: ["where"] }),
    ],
    ["that lost its last", local({ clauses: ["where.id"] }), local()],
    ["that gained one", local(), local({ clauses: ["where.id"] })],
  ])("reports an effect's clauses %s as modified", (_label, before, after) => {
    expect(effectDelta([before], [after])).toEqual({
      added: [],
      removed: [],
      modified: [after],
      modifiedFrom: [before],
    })
  })

  it("compares a request without the Symbols serving it", () => {
    expect(
      effectDelta(
        [httpRequestEffect(6, { servedBy: [symbolId("ts:src/server.ts#invoices")] })],
        [httpRequestEffect(6)],
      ),
    ).toEqual(NOTHING)
  })

  it("reports a changed target as added + removed", () => {
    const after = local({ target: "prisma.invoice.create" })
    expect(effectDelta([local()], [after])).toEqual({
      added: [after],
      removed: [local()],
      modified: [],
    })
  })
})

describe("effects that appear in another order", () => {
  const save = effect({ id: "db.write", target: "a.save", plugin: "effects-prisma", line: 2 })
  const emit = effect({
    id: "event.publish",
    target: "events.emit",
    plugin: "effects-nest",
    line: 3,
  })
  const audit = effect({
    id: "db.write",
    target: "audit.create",
    plugin: "effects-prisma",
    line: 4,
  })
  const create = effect({ id: "db.write", target: "c.create", plugin: "effects-prisma", line: 5 })
  const viaCallee = (target: string) =>
    effect({
      id: "db.read",
      target,
      plugin: "effects-prisma",
      propagated: true,
      derivedFrom: ["ts:src/b.ts#b"],
    })
  const post = (path: string, line: number) => httpRequestEffect(line, { path })
  const effectsOf = (base: Effect[], head: Effect[]) => {
    const delta = computeSymbolDelta(
      symbolWith({ effects: base }, "a"),
      symbolWith({ effects: head }, "b"),
    )
    return { reordered: delta.effectsReordered, effects: delta.effects }
  }

  it("flags a swap that pairs every entry, so the logic change has something to name", () => {
    expect(effectsOf([save, emit], [emit, save])).toEqual({ reordered: true, effects: NOTHING })
  })

  it.each([
    ["an effect moved past a repeat of another", [save, emit, save], [save, save, emit]],
    [
      "the entries both sides hold, past one added and one removed",
      [audit, save, emit],
      [emit, save, create],
    ],
    [
      "two targets that traded places while one's id changed",
      [save, emit],
      [emit, { ...save, id: "db.delete" }],
    ],
  ])("flags %s", (_label, base, head) => {
    expect(effectsOf(base, head).reordered).toBe(true)
  })

  it("flags two requests on one target that traded places, pairing every entry", () => {
    expect(effectsOf([post("/a", 2), post("/b", 3)], [post("/b", 2), post("/a", 3)])).toEqual({
      reordered: true,
      effects: NOTHING,
    })
  })

  it("flags two calls on one target that traded places, told apart by their clauses", () => {
    const [first, second] = [
      { ...save, clauses: ["where.id"] },
      { ...save, clauses: ["where.name"], line: 3 },
    ]
    const swapped = [
      { ...second, line: 2 },
      { ...first, line: 3 },
    ]
    expect(effectsOf([first, second], swapped)).toEqual({ reordered: true, effects: NOTHING })
  })

  it("does not flag two requests on one target that kept their places, one of them sent elsewhere", () => {
    expect(effectsOf([post("/a", 2), post("/b", 3)], [post("/a", 2), post("/c", 3)])).toEqual({
      reordered: false,
      effects: {
        added: [],
        removed: [],
        modified: [post("/c", 3)],
        modifiedFrom: [post("/b", 3)],
      },
    })
  })

  it.each([
    ["the same order", [save, emit], [save, emit]],
    ["an effect added between them", [save, emit], [save, audit, emit]],
    ["the first of three removed", [save, emit, audit], [emit, audit]],
    [
      "two effects on one target that traded places, one plugin's and another's",
      [save, { ...save, id: "x-audit:record", plugin: "audit" }],
      [{ ...save, id: "x-audit:record", plugin: "audit" }, save],
    ],
    [
      "propagated effects in another order",
      [viaCallee("x"), viaCallee("y")],
      [viaCallee("y"), viaCallee("x")],
    ],
    ["a local effect moved past a propagated one", [save, viaCallee("x")], [viaCallee("x"), save]],
    [
      "a request sent with another method as it moved past another effect, which reads as the edit",
      [httpRequestEffect(2), save],
      [save, httpRequestEffect(3, { method: "DELETE" })],
    ],
  ])("does not flag %s", (_label, base, head) => {
    expect(effectsOf(base, head).reordered).toBe(false)
  })
})

describe("calls", () => {
  const callDelta = (base: IRSymbol["calls"], head: IRSymbol["calls"]) =>
    computeSymbolDelta(symbolWith({ calls: base }, "a"), symbolWith({ calls: head }, "b"), {
      lineFuzz: 2,
    }).calls

  it("reports a call whose resolution changed as modified", () => {
    const before = call({ target: "helper.doWork", line: 20 })
    const after = call({ target: "helper.doWork", line: 20, resolved: "ts:src/util.ts#doWork" })
    expect(callDelta([before], [after])).toEqual({
      added: [],
      removed: [],
      modified: [after],
      modifiedFrom: [before],
    })
  })

  it("reports nothing where a function called in an arrow is passed by its name instead", () => {
    const called = call({ target: "save", line: 20, resolved: "ts:src/store.ts#save" })
    expect(callDelta([called], [{ ...called, passed: true }])).toEqual({
      added: [],
      removed: [],
      modified: [],
    })
  })

  it("reports an edited call beyond the line window as added + removed", () => {
    const before = call({ target: "helper.doWork", line: 20 })
    const after = call({ target: "helper.doWork", line: 100, resolved: "ts:src/helper.ts#doWork" })
    expect(callDelta([before], [after])).toEqual({
      added: [after],
      removed: [before],
      modified: [],
    })
  })
})

describe("middleware", () => {
  const middlewareDelta = (base: string[] | undefined, head: string[] | undefined) =>
    computeSymbolDelta(
      symbolWith(base === undefined ? {} : { middleware: base }, "a"),
      symbolWith(head === undefined ? {} : { middleware: head }, "b"),
    ).middleware

  it.each<[string, string[] | undefined, string[] | undefined, object]>([
    [
      "one removed",
      ["auth", "audit"],
      ["audit"],
      { added: [], removed: ["auth"], reordered: false },
    ],
    ["one added", ["audit"], ["auth", "audit"], { added: ["auth"], removed: [], reordered: false }],
    [
      "two swapped",
      ["auth", "audit"],
      ["audit", "auth"],
      { added: [], removed: [], reordered: true },
    ],
    [
      "the last one removed",
      ["auth"],
      undefined,
      { added: [], removed: ["auth"], reordered: false },
    ],
    [
      "the first one added",
      undefined,
      ["auth"],
      { added: ["auth"], removed: [], reordered: false },
    ],
    [
      "none moved",
      ["auth", "audit"],
      ["auth", "audit"],
      { added: [], removed: [], reordered: false },
    ],
    [
      "one of a repeated name removed",
      ["audit", "auth", "audit"],
      ["auth", "audit"],
      { added: [], removed: ["audit"], reordered: false },
    ],
    [
      "one replaced while the rest kept their order",
      ["auth", "validate(a)", "audit"],
      ["auth", "validate(b)", "audit"],
      { added: ["validate(b)"], removed: ["validate(a)"], reordered: false },
    ],
    [
      "one removed and the rest reordered",
      ["x", "y", "z"],
      ["z", "x"],
      { added: [], removed: ["y"], reordered: true },
    ],
    [
      "two inner ones of four swapped",
      ["a", "b", "c", "d"],
      ["a", "c", "b", "d"],
      { added: [], removed: [], reordered: true },
    ],
    [
      "one added among four that kept their order",
      ["a", "b", "c", "d"],
      ["a", "b", "e", "c", "d"],
      { added: ["e"], removed: [], reordered: false },
    ],
  ])("reports %s", (_what, base, head, expected) => {
    expect(middlewareDelta(base, head)).toEqual(expected)
  })

  it("is left out when neither side names any", () => {
    expect(computeSymbolDelta(symbolWith({}, "a"), symbolWith({}, "b"))).not.toHaveProperty(
      "middleware",
    )
  })
})

describe("shape", () => {
  const m = (name: string, text: string = name): ShapeMember => ({ name, text })
  const model = symbolWith(
    { dropped: true, dropReason: "interface (data model)", fingerprint: zeroFp() },
    "a",
  )
  const shapeDelta = (base: ShapeMember[] | undefined, head: ShapeMember[] | undefined) =>
    computeSymbolDelta(withShape(model, base), withShape(model, head))

  it.each<[string, ShapeMember[] | undefined, ShapeMember[] | undefined, ShapeDelta]>([
    [
      "a member made optional and one added",
      [m("amount", "amount: number"), m("id", "id: string")],
      [m("amount", "amount?: number"), m("currency", "currency: string"), m("id", "id: string")],
      {
        added: [m("currency", "currency: string")],
        removed: [],
        modified: [{ name: "amount", before: "amount: number", after: "amount?: number" }],
      },
    ],
    [
      "a union constituent edited, which is a removal and an addition",
      [m('"draft"', '| "draft"'), m('"paid"', '| "paid"')],
      [m('"drafted"', '| "drafted"'), m('"paid"', '| "paid"')],
      {
        added: [m('"drafted"', '| "drafted"')],
        removed: [m('"draft"', '| "draft"')],
        modified: [],
      },
    ],
    [
      "one of two members of a name edited, the other paired exactly",
      [m("g", "get g(): number"), m("g", "set g(v: number)")],
      [m("g", "get g(): string"), m("g", "set g(v: number)")],
      {
        added: [],
        removed: [],
        modified: [{ name: "g", before: "get g(): number", after: "get g(): string" }],
      },
    ],
    [
      "a duplicate member gained",
      [m('"a"', '| "a"')],
      [m('"a"', '| "a"'), m('"a"', '| "a"')],
      { added: [m('"a"', '| "a"')], removed: [], modified: [] },
    ],
    [
      "a base the plugin did not describe",
      undefined,
      [m("a", "a: string"), m("b", "b: number")],
      { added: [m("a", "a: string"), m("b", "b: number")], removed: [], modified: [] },
    ],
    [
      "a head the plugin did not describe",
      [m("a", "a: string"), m("b", "b: number")],
      undefined,
      { added: [], removed: [m("a", "a: string"), m("b", "b: number")], modified: [] },
    ],
  ])("reports %s", (_what, base, head, expected) => {
    const delta = shapeDelta(base, head)

    expect(delta.shapeChanged).toBe(true)
    expect(delta.shape).toEqual(expected)
  })

  it("is present with no member, and unset, where both sides list the same members", () => {
    const members = [m("a", "a: string"), m("b", "b: number")]

    expect(shapeDelta(members, [...members].reverse())).toMatchObject({
      shapeChanged: false,
      shape: NOTHING,
    })
  })

  it("is set without a member where an empty data model meets one the plugin did not describe", () => {
    expect(shapeDelta(undefined, [])).toMatchObject({ shapeChanged: true, shape: NOTHING })
  })

  it("is left out, and unset, when neither side is a data model", () => {
    const delta = computeSymbolDelta(symbolWith({}, "a"), symbolWith({}, "b"))

    expect(delta.shapeChanged).toBe(false)
    expect(delta).not.toHaveProperty("shape")
  })
})

describe("signature", () => {
  const signatureDelta = (base: Signature | null, head: Signature | null) =>
    computeSymbolDelta(symbolWith({ signature: base }, "a"), symbolWith({ signature: head }, "b"))
      .signature
  const UNCHANGED_FLAGS = {
    asyncChanged: false,
    generatorChanged: false,
    typeParametersChanged: false,
  }

  it("is null when neither side has one", () => {
    expect(signatureDelta(null, null)).toBeNull()
  })

  it("puts every list of a gained signature in added, and reads its flags against the defaults", () => {
    expect(
      signatureDelta(null, sig({ inputs: [{ name: "x", type: "string" }], async: true })),
    ).toEqual<SignatureDelta>({
      inputs: { added: [{ name: "x", type: "string" }], removed: [], modified: [] },
      outputs: { added: ["void"], removed: [], modified: [] },
      throws: NOTHING,
      ...UNCHANGED_FLAGS,
      asyncChanged: true,
    })
  })

  it("puts every list of a lost signature in removed, and reads its flags against the defaults", () => {
    expect(
      signatureDelta(sig({ throws: ["AuthError"], generator: true, typeParameters: ["T"] }), null),
    ).toEqual<SignatureDelta>({
      inputs: NOTHING,
      outputs: { added: [], removed: ["void"], modified: [] },
      throws: { added: [], removed: ["AuthError"], modified: [] },
      asyncChanged: false,
      generatorChanged: true,
      typeParametersChanged: true,
    })
  })

  it("reports an input whose type changed as modified, and outputs by position", () => {
    expect(
      signatureDelta(
        sig({ inputs: [{ name: "x", type: "string" }] }),
        sig({ inputs: [{ name: "x", type: "number" }], outputs: ["boolean"] }),
      ),
    ).toEqual<SignatureDelta>({
      inputs: {
        added: [],
        removed: [],
        modified: [{ name: "x", type: "number" }],
        modifiedFrom: [{ name: "x", type: "string" }],
      },
      outputs: { added: ["boolean"], removed: ["void"], modified: [] },
      throws: NOTHING,
      ...UNCHANGED_FLAGS,
    })
  })

  it.each<[string, Partial<SignatureInput>, Partial<SignatureInput>]>([
    ["turns optional", {}, { optional: true }],
    ["turns into a rest parameter", {}, { rest: true }],
    ["turns into a parameter property", {}, { modifiers: ["private"] }],
    ["changes its accessibility", { modifiers: ["private"] }, { modifiers: ["public"] }],
    ["gains a decorator", {}, { decorators: ["Inject(TOKEN)"] }],
    [
      "changes a decorator's argument",
      { decorators: ["Inject(A)"] },
      { decorators: ["Inject(B)"] },
    ],
  ])("reports an input that %s as modified, since the api moved with it", (_, from, to) => {
    expect(
      signatureDelta(
        sig({ inputs: [{ name: "x", type: "string", ...from }] }),
        sig({ inputs: [{ name: "x", type: "string", ...to }] }),
      )?.inputs,
    ).toEqual({
      added: [],
      removed: [],
      modified: [{ name: "x", type: "string", ...to }],
      modifiedFrom: [{ name: "x", type: "string", ...from }],
    })
  })

  it.each<[string, Partial<SignatureInput>, Partial<SignatureInput>]>([
    [
      "reorders its decorators",
      { decorators: ["Optional()", "Inject(T)"] },
      { decorators: ["Inject(T)", "Optional()"] },
    ],
    ["writes no modifier and no decorator as empty lists", {}, { modifiers: [], decorators: [] }],
  ])("reports nothing for an input that %s, which the api reads alike", (_, from, to) => {
    expect(
      signatureDelta(
        sig({ inputs: [{ name: "x", type: "string", ...from }] }),
        sig({ inputs: [{ name: "x", type: "string", ...to }] }),
      )?.inputs,
    ).toEqual(NOTHING)
  })

  it("does not compare the bindings a plugin read out of a destructuring input", () => {
    const destructured = { name: "{ id }", type: "Request" }
    expect(
      signatureDelta(
        sig({ inputs: [destructured] }),
        sig({ inputs: [{ ...destructured, bindings: ["id"] }] }),
      )?.inputs,
    ).toEqual(NOTHING)
  })

  const a = { name: "a", type: "string" }
  const b = { name: "b", type: "number" }
  const c = { name: "c", type: "Date" }
  const retyped = { ...b, type: "bigint" }

  it.each<[string, SignatureInput[], SignatureInput[], ArrayDelta]>([
    ["put in front of the others", [b, c], [a, b, c], { ...NOTHING, added: [a] }],
    ["taken from in front of the others", [a, b, c], [b, c], { ...NOTHING, removed: [a] }],
    [
      "put in front of one that was retyped",
      [b],
      [a, retyped],
      { added: [a], removed: [], modified: [retyped], modifiedFrom: [b] },
    ],
    ["moved past another", [a, b, c], [b, a, c], { added: [a], removed: [a], modified: [] }],
    ["renamed in place", [a, b], [c, b], { added: [c], removed: [a], modified: [] }],
    [
      "taken from between two of one name, which keep the types they had",
      [{ name: "_", type: "Req" }, b, { name: "_", type: "Res" }],
      [{ name: "_", type: "Res" }],
      { added: [], removed: [{ name: "_", type: "Req" }, b], modified: [] },
    ],
  ])("names only the input that was %s", (_, base, head, inputs) => {
    expect(signatureDelta(sig({ inputs: base }), sig({ inputs: head }))?.inputs).toEqual(inputs)
  })

  it("compares throws as a set", () => {
    const base = sig({ throws: ["AuthError", "RateLimitError"] })
    expect(signatureDelta(base, sig({ throws: ["RateLimitError", "AuthError"] }))?.throws).toEqual(
      NOTHING,
    )
    expect(
      signatureDelta(base, sig({ throws: ["RateLimitError", "TimeoutError"] }))?.throws,
    ).toEqual({ added: ["TimeoutError"], removed: ["AuthError"], modified: [] })
  })

  const taking = (type: string) => sig({ inputs: [{ name: "x", type }] })

  it.each<[string, Signature | null, Signature | null, OverloadsDelta | undefined]>([
    [
      "lists the ones each side alone declares",
      sig({ overloads: [taking("A"), taking("B")] }),
      sig({ overloads: [taking("A"), taking("C")] }),
      { added: [taking("C")], removed: [taking("B")], reordered: false },
    ],
    [
      "says when the ones both declare run in another order",
      sig({ overloads: [taking("A"), taking("B")] }),
      sig({ overloads: [taking("B"), taking("A")] }),
      { added: [], removed: [], reordered: true },
    ],
    [
      "tells an addition, a removal and another order apart",
      sig({ overloads: [taking("A"), taking("B"), taking("C")] }),
      sig({ overloads: [taking("B"), taking("A"), taking("D")] }),
      { added: [taking("D")], removed: [taking("C")], reordered: true },
    ],
    [
      "counts one written twice as two",
      sig({ overloads: [taking("A"), taking("A")] }),
      sig({ overloads: [taking("A")] }),
      { added: [], removed: [taking("A")], reordered: false },
    ],
    [
      "puts every one of a gained signature in added",
      null,
      sig({ overloads: [taking("A")] }),
      { added: [taking("A")], removed: [], reordered: false },
    ],
    [
      "puts every one of a lost signature in removed",
      sig({ overloads: [taking("A")] }),
      null,
      { added: [], removed: [taking("A")], reordered: false },
    ],
    ["is left out where neither side is overloaded", sig(), taking("A"), undefined],
  ])("of overloads %s", (_, base, head, expected) => {
    expect(signatureDelta(base, head)?.overloads).toEqual(expected)
  })

  it.each<[string, Signature | null, Signature | null, boolean | undefined]>([
    ["is set where it changed", sig({ receiver: "&self" }), sig({ receiver: "self" }), true],
    ["is set where one side has none", sig({ receiver: "&self" }), sig(), true],
    ["is set where one side has no signature", null, sig({ receiver: "&self" }), true],
    ["is unset where both agree", sig({ receiver: "&self" }), sig({ receiver: "&self" }), false],
    ["is left out where neither side has one", sig(), sig({ async: true }), undefined],
  ])("receiverChanged %s", (_, base, head, expected) => {
    expect(signatureDelta(base, head)?.receiverChanged).toBe(expected)
  })

  it.each<[string, Partial<Signature>, keyof typeof UNCHANGED_FLAGS]>([
    ["async", { async: true }, "asyncChanged"],
    ["generator", { generator: true }, "generatorChanged"],
    ["typeParameters", { typeParameters: ["T"] }, "typeParametersChanged"],
  ])("sets only the %s flag when that alone moved", (_, moved, flag) => {
    expect(signatureDelta(sig(), sig(moved))).toEqual<SignatureDelta>({
      inputs: NOTHING,
      outputs: NOTHING,
      throws: NOTHING,
      ...UNCHANGED_FLAGS,
      [flag]: true,
    })
  })
})
