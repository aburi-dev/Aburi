import { fp, guardedBody, makeSymbol, rule, sig, zeroFp } from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { matchStageLogicFingerprint, matchStageNameSignature } from "../src"
import { bare, changesBetween, guarded } from "./helpers"

const SHARED_LOGIC = "111111111111"

/** A method on the one logic every method here shares, which names a guard. */
const withLogic = (file: string, name: string) => guarded(file, name, SHARED_LOGIC)

function stage3(base: readonly IRSymbol[], head: readonly IRSymbol[]) {
  const result = matchStageLogicFingerprint(base, head)
  return {
    pairs: result.matched.map((pair) => [pair.base.id, pair.head.id, pair.rationale]),
    remainingBase: result.remainingBase.map((symbol) => symbol.id),
    remainingHead: result.remainingHead.map((symbol) => symbol.id),
  }
}

describe("matchStageLogicFingerprint", () => {
  it("skips dropped Symbols, whose zeroed fingerprints would all collide", () => {
    const base = makeSymbol({
      id: "ts:a.ts#DtoA",
      name: "DtoA",
      dropped: true,
      fingerprint: zeroFp(),
    })
    const head = makeSymbol({
      id: "ts:a.ts#DtoB",
      name: "DtoB",
      dropped: true,
      fingerprint: zeroFp(),
    })
    expect(stage3([base], [head]).pairs).toEqual([])
  })

  it("pairs a lone base with a lone head however unlike their names are", () => {
    expect(
      stage3([withLogic("src/a.ts", "Svc.alpha")], [withLogic("src/b.ts", "Other.omega")]),
    ).toEqual({
      pairs: [["ts:src/a.ts#Svc.alpha", "ts:src/b.ts#Other.omega", "logic-fingerprint"]],
      remainingBase: [],
      remainingHead: [],
    })
  })

  it("lets names decide between several bases", () => {
    const winner = withLogic("src/a.ts", "Cls.readUser")
    const loser = withLogic("src/a.ts", "Cls.somethingElse")
    expect(stage3([winner, loser], [withLogic("src/b.ts", "Cls.readUser")])).toEqual({
      pairs: [[winner.id, "ts:src/b.ts#Cls.readUser", "logic-fingerprint+name-disambiguation"]],
      remainingBase: [loser.id],
      remainingHead: [],
    })
  })

  it("leaves a group whose names cannot reach 0.85 whole for later stages", () => {
    const body = (file: string, name: string) =>
      makeSymbol({
        id: `ts:${file}#${name}`,
        name,
        kind: "class",
        fingerprint: { api: "aaaaaaaaaaaa", logic: "222222222222", syntax: "bbbbbbbbbbbb" },
        rules: guardedBody("222222222222"),
      })
    expect(
      stage3([body("src/a.ts", "Alpha"), body("src/b.ts", "Beta")], [body("src/c.ts", "Gamma")])
        .pairs,
    ).toEqual([])
  })

  it("pairs the base a scored round leaves alone unconditionally", () => {
    expect(
      changesBetween(
        [withLogic("src/a.ts", "Svc.createOrder"), withLogic("src/b.ts", "Svc.zzz")],
        [withLogic("src/c.ts", "Svc.createOrder"), withLogic("src/d.ts", "Svc.qqq")],
      ),
    ).toEqual([
      "moved ts:src/a.ts#Svc.createOrder -> ts:src/c.ts#Svc.createOrder",
      "moved ts:src/b.ts#Svc.zzz -> ts:src/d.ts#Svc.qqq",
    ])
  })

  it.each([
    [
      "one base is the closer name",
      [withLogic("src/zzz.ts", "Svc.createOrder"), withLogic("src/aaa.ts", "Svc.deleteInvoice")],
      [withLogic("src/mid.ts", "Svc.createOrder")],
      [
        "moved ts:src/zzz.ts#Svc.createOrder -> ts:src/mid.ts#Svc.createOrder",
        "removed ts:src/aaa.ts#Svc.deleteInvoice",
      ],
    ],
    [
      "two bases tie, settling on the lower base id",
      [withLogic("src/aaa.ts", "Svc.createOrder"), withLogic("src/zzz.ts", "Svc.createOrder")],
      [withLogic("src/mid.ts", "Svc.createOrder")],
      [
        "moved ts:src/aaa.ts#Svc.createOrder -> ts:src/mid.ts#Svc.createOrder",
        "removed ts:src/zzz.ts#Svc.createOrder",
      ],
    ],
    [
      "a lone base has one closer head",
      [withLogic("src/a.ts", "Svc.createOrder")],
      [withLogic("src/b.ts", "Svc.createOrder"), withLogic("src/c.ts", "Other.omega")],
      [
        "added ts:src/c.ts#Other.omega",
        "moved ts:src/a.ts#Svc.createOrder -> ts:src/b.ts#Svc.createOrder",
      ],
    ],
    [
      "a lone base has two heads that tie, settling on the lower head id",
      [withLogic("src/mid.ts", "Svc.createOrder")],
      [withLogic("src/aaa.ts", "Svc.createOrder"), withLogic("src/zzz.ts", "Svc.createOrder")],
      [
        "added ts:src/zzz.ts#Svc.createOrder",
        "moved ts:src/mid.ts#Svc.createOrder -> ts:src/aaa.ts#Svc.createOrder",
      ],
    ],
  ])("answers the same whichever way the arrays are written when %s", (_, base, head, expected) => {
    expect(changesBetween(base, head)).toEqual(expected)
    expect(changesBetween([...base].reverse(), [...head].reverse())).toEqual(expected)
  })
})

describe("matchStageLogicFingerprint over a logic fingerprint that names nothing", () => {
  it.each([
    ["an unrelated class", bare("src/invoice.ts", "InvoiceRenderer")],
    ["an unrelated function", bare("src/invoice.ts", "renderInvoiceTotal", "function")],
  ])("does not pair a lone deleted function with %s", (_, head) => {
    const base = bare("src/mail.ts", "sendWelcomeEmail", "function")
    expect(stage3([base], [head])).toEqual({
      pairs: [],
      remainingBase: [base.id],
      remainingHead: [head.id],
    })
  })

  it.each([
    ["one `for` loop", rule({ type: "loop", loopKind: "for" })],
    [
      "one `for` loop with a header",
      rule({ type: "loop", loopKind: "for", condition: "const item of items" }),
    ],
    ["one branch", rule({ type: "branch", condition: "enabled" })],
    ["one `try`", rule({ type: "try" })],
  ])("treats a body of only %s as naming nothing", (_, shape) => {
    const base = bare("src/mail.ts", "sendAllEmails", "function", [shape])
    const head = bare("src/invoice.ts", "renderInvoiceRows", "function", [shape])
    expect(base.fingerprint.logic).toBe(head.fingerprint.logic)
    expect(stage3([base], [head]).pairs).toEqual([])
  })

  it.each([
    [
      "a constant whose value changed",
      "const",
      "REQUEST_TIMEOUT_MS",
      [rule({ type: "value", expr: "5000" })],
      [rule({ type: "value", expr: "10000" })],
    ],
    [
      "an enum that gained a member",
      "enum",
      "UserRole",
      [rule({ type: "value", expr: "Admin" }), rule({ type: "value", expr: "Guest" })],
      [
        rule({ type: "value", expr: "Admin" }),
        rule({ type: "value", expr: "Guest" }),
        rule({ type: "value", expr: "Owner" }),
      ],
    ],
    [
      "a body whose branch changed its condition",
      "function",
      "notifyIfEnabled",
      [rule({ type: "branch", condition: "enabled" })],
      [rule({ type: "branch", condition: "!enabled" })],
    ],
  ] as const)("pairs %s by its name when it moves file", (_, kind, name, before, after) => {
    const base = bare("src/a.ts", name, kind, [...before])
    const head = bare("src/b.ts", name, kind, [...after])
    expect(base.fingerprint.logic).not.toBe(head.fingerprint.logic)
    expect(stage3([base], [head]).pairs).toEqual([
      [base.id, head.id, "logic-fingerprint+name-disambiguation"],
    ])
  })

  it("leaves two unrelated top-level `main`s apart", () => {
    expect(
      stage3(
        [bare("src/tool-a.ts", "main", "function")],
        [bare("src/tool-b.ts", "main", "function")],
      ).pairs,
    ).toEqual([])
  })

  it("pairs a class whose name says two words when it moves file", () => {
    const base = bare("src/old.ts", "InvoiceRenderer")
    const head = bare("src/new.ts", "InvoiceRenderer")
    expect(stage3([base], [head]).pairs).toEqual([
      [base.id, head.id, "logic-fingerprint+name-disambiguation"],
    ])
  })

  it("leaves a class whose name says one word apart, while its method pairs", () => {
    const oldMethod = bare("src/old.ts", "Invoice.render", "method")
    const newMethod = bare("src/new.ts", "Invoice.render", "method")
    expect(
      stage3(
        [bare("src/old.ts", "Invoice"), oldMethod],
        [bare("src/new.ts", "Invoice"), newMethod],
      ),
    ).toEqual({
      pairs: [[oldMethod.id, newMethod.id, "logic-fingerprint+name-disambiguation"]],
      remainingBase: ["ts:src/old.ts#Invoice"],
      remainingHead: ["ts:src/new.ts#Invoice"],
    })
  })

  it("keeps a function and a class of one admissible name apart on their kind alone", () => {
    expect(
      stage3(
        [bare("src/a.ts", "InvoiceRenderer", "function")],
        [bare("src/b.ts", "InvoiceRenderer")],
      ).pairs,
    ).toEqual([])
  })

  it("holds the 0.85 bar: 6/7 of a name pairs, 5/6 does not", () => {
    const base = bare("src/a.ts", "fetchUserAccountBillingInvoiceTotal", "function")
    const longer = bare("src/b.ts", "fetchUserAccountBillingInvoiceTotalAmount", "function")
    expect(stage3([base], [longer]).pairs).toEqual([
      [base.id, longer.id, "logic-fingerprint+name-disambiguation"],
    ])
    expect(
      stage3([base], [bare("src/b.ts", "fetchUserAccountBillingInvoice", "function")]).pairs,
    ).toEqual([])
  })

  it.each([
    ["17 of 20 words, exactly the bar", 17, true],
    ["16 of 20 words", 16, false],
  ])("reads names that share %s beside others of the same words", (_, kept, pairs) => {
    const words = [..."abcdefghijklmnopqrst"].map((letter) => letter.repeat(3))
    const named = (file: string, parts: readonly string[]) =>
      bare(file, parts.join("_"), "function")
    const base = named("src/old.ts", words)
    const head = named("src/new.ts", words.slice(0, kept))
    const besides = words.map((word, i) => named(`src/${i}.ts`, [word, ...words.slice(0, 5), "x"]))
    expect(stage3([...besides, base], [head]).pairs).toEqual(
      pairs ? [[base.id, head.id, "logic-fingerprint+name-disambiguation"]] : [],
    )
  })

  it("pairs names of the same words first, in the order of their ids", () => {
    const named = (file: string, name: string) => bare(file, name, "function")
    expect(
      changesBetween(
        [
          named("src/c.ts", "loadUserAccountBillingInvoiceTotal"),
          named("src/b.ts", "loadUserAccountBillingInvoiceTotal"),
          named("src/a.ts", "loadUserAccountBillingInvoiceTotalAmount"),
        ],
        [
          named("src/z.ts", "loadTotalUserAccountBillingInvoice"),
          named("src/y.ts", "loadUserAccountBillingInvoiceTotal"),
          named("src/x.ts", "loadUserAccountBillingInvoiceTotalSum"),
        ],
      ),
    ).toEqual([
      "added ts:src/x.ts#loadUserAccountBillingInvoiceTotalSum",
      "moved ts:src/b.ts#loadUserAccountBillingInvoiceTotal -> ts:src/y.ts#loadUserAccountBillingInvoiceTotal",
      "moved ts:src/c.ts#loadUserAccountBillingInvoiceTotal -> ts:src/z.ts#loadTotalUserAccountBillingInvoice",
      "removed ts:src/a.ts#loadUserAccountBillingInvoiceTotalAmount",
    ])
  })

  it.each<[string, (i: number) => string, (i: number) => string, number]>([
    ["of one name each", (i) => `OrderService${i}.run`, (i) => `OrderService${i}.run`, 20_000],
    ["all of one name", () => "getServerSideProps", () => "getServerSideProps", 20_000],
    ["renamed by one word", (i) => `OrderService${i}.run`, (i) => `OrderQueue${i}.run`, 0],
  ])("reads 20,000 moved functions %s without scoring each against each", (_, was, now, paired) => {
    const functions = (directory: string, nameOf: (i: number) => string) =>
      Array.from({ length: 20_000 }, (_, i) => bare(`${directory}/f${i}.ts`, nameOf(i), "function"))
    expect(stage3(functions("old", was), functions("new", now)).pairs).toHaveLength(paired)
  })

  it("refuses a pair below the bar whether or not its base was the last one left", () => {
    const moved = bare("src/a.ts", "parseAmount", "function")
    const renamed = bare("src/b.ts", "parseAmountValue", "function")
    expect(stage3([moved], [renamed]).pairs).toEqual([])
    expect(
      stage3([moved, bare("src/audit.ts", "flushAuditLog", "function")], [renamed]).pairs,
    ).toEqual([])
  })

  it("does not fall back to pairing a lone base after a scored round", () => {
    const before = bare("src/a.ts", "createOrderEntry", "function")
    const after = bare("src/b.ts", "createOrderEntry", "function")
    expect(
      stage3(
        [before, bare("src/mail.ts", "sendWelcomeEmail", "function")],
        [after, bare("src/invoice.ts", "renderInvoiceTotal", "function")],
      ),
    ).toEqual({
      pairs: [[before.id, after.id, "logic-fingerprint+name-disambiguation"]],
      remainingBase: ["ts:src/mail.ts#sendWelcomeEmail"],
      remainingHead: ["ts:src/invoice.ts#renderInvoiceTotal"],
    })
  })

  it("leaves a renamed call-only method to stage 4, which refuses it too", () => {
    const base = makeSymbol({ ...bare("src/a.ts", "Cls.getUser", "method"), signature: sig() })
    const head = makeSymbol({ ...bare("src/a.ts", "Cls.fetchUser", "method"), signature: sig() })
    const afterStage3 = matchStageLogicFingerprint([base], [head])
    expect(afterStage3.matched).toEqual([])
    expect(
      matchStageNameSignature(afterStage3.remainingBase, afterStage3.remainingHead, { paired: [] })
        .matched,
    ).toEqual([])
  })
})

describe("matchStageLogicFingerprint across kinds", () => {
  const body = (id: string, kind: IRSymbol["kind"], over: Partial<IRSymbol> = {}) =>
    makeSymbol({
      id,
      name: id.slice(id.indexOf("#") + 1),
      kind,
      fingerprint: fp("shared"),
      rules: guardedBody("total > 0"),
      ...over,
    })

  it("never pairs across kinds, even on a fingerprint that names something", () => {
    expect(
      matchStageLogicFingerprint([body("ts:a.ts#Foo", "function")], [body("ts:b.ts#Foo", "class")])
        .matched,
    ).toEqual([])
  })

  it.each([
    [
      "a method extracted into a function",
      body("ts:src/a.ts#Cart.computeTotal", "method", { signature: sig() }),
      body("ts:src/b.ts#computeTotal", "function", { signature: sig() }),
    ],
    [
      "an enum rewritten as a `const` in another file",
      makeSymbol({ id: "ts:src/a.ts#OrderStatus", name: "OrderStatus", kind: "enum" }),
      makeSymbol({ id: "ts:src/b.ts#OrderStatus", name: "OrderStatus", kind: "const" }),
    ],
  ])("gives up %s, which stage 4 does not take either", (_, base, head) => {
    const afterStage3 = matchStageLogicFingerprint([base], [head])
    expect(afterStage3.matched).toEqual([])
    expect(
      matchStageNameSignature(afterStage3.remainingBase, afterStage3.remainingHead, { paired: [] })
        .matched,
    ).toEqual([])
  })
})
