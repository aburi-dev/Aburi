import { decorator, effect, httpRequestEffect, rule, sig, symbolId } from "@aburi/test-support"
import type { Effect, Symbol as IRSymbol, Rule } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { logicFingerprint, logicNamesNothing, logicShapeFingerprint } from "../../src/index"
import { makeSymbol, type SymbolOverrides } from "../fixtures/ir"

function localEffect(id: string, target: string, line: number): Effect {
  return effect({ id, target, plugin: "effects-test", line })
}

function propagatedEffect(id: string, target: string): Effect {
  return effect({
    id,
    target,
    plugin: "effects-test",
    propagated: true,
    derivedFrom: ["ts:src/invoice.ts#saveInvoice"],
  })
}

const GUARD = rule({ type: "guard", line: 3, condition: "amount <= 0" })
const THROW = rule({ type: "throw", line: 5, what: "AmountInvalid" })
const WRITE = localEffect("db.write", "prisma.invoice.create", 8)
const PUBLISH = localEffect("event.publish", "eventBus.emit", 10)

function body(overrides: SymbolOverrides = {}): IRSymbol {
  return makeSymbol("ts:src/a.ts#foo", {
    rules: [GUARD, THROW],
    effects: [WRITE, PUBLISH],
    ...overrides,
  })
}

/** A caller with no rules, so its logic input is its effects alone. */
function caller(...effects: Effect[]): IRSymbol {
  return makeSymbol("ts:src/invoice.ts#handleCheckout", { effects })
}

describe("logicFingerprint ignores", () => {
  it.each<[string, IRSymbol, IRSymbol]>([
    [
      "the Symbol's position, confidence and provenance",
      body({
        source: {
          file: "src/a.ts",
          startLine: 42,
          endLine: 99,
          startColumn: null,
          endColumn: null,
        },
        confidence: "medium",
        derivedBy: ["convention:service-suffix"],
      }),
      body(),
    ],
    ["calls", body({ calls: [{ target: "console.log", line: 12, resolved: null }] }), body()],
    ["decorators", body({ decorators: [decorator({ name: "UseGuards" })] }), body()],
    ["the signature", body({ signature: sig({ inputs: [{ name: "a", type: "A" }] }) }), body()],
    ["extKind", body({ extKind: "fp:match:exhaustive" }), body({ extKind: "fp:match" })],
    [
      "whitespace inside a rule string",
      body({ rules: [{ ...GUARD, condition: "amount  \n  <=  0" }, THROW] }),
      body(),
    ],
    [
      "whitespace inside what a condition was given",
      body({ rules: [{ ...GUARD, given: ["amount  =\n price"] }, THROW] }),
      body({ rules: [{ ...GUARD, given: ["amount = price"] }, THROW] }),
    ],
    [
      "a rule's line",
      body({
        rules: [
          { ...GUARD, line: 30 },
          { ...THROW, line: 50 },
        ],
      }),
      body(),
    ],
    [
      "which effect id classified a target",
      body({
        effects: [
          { ...WRITE, id: "x-prisma:create" },
          { ...PUBLISH, id: "x-nest:emit" },
        ],
      }),
      body(),
    ],
    [
      "which plugin classified a target",
      body({ effects: [{ ...WRITE, plugin: "effects-alternate" }, PUBLISH] }),
      body(),
    ],
    [
      "`propagated: false` written out on a local effect",
      caller({ ...WRITE, propagated: false }),
      caller(WRITE),
    ],
    [
      "where a propagated effect sits among the local ones",
      caller(propagatedEffect("db.write", "a.propagated"), WRITE, PUBLISH),
      caller(WRITE, PUBLISH, propagatedEffect("db.write", "a.propagated")),
    ],
    [
      "an id change that reorders two propagated effects",
      caller(
        propagatedEffect("event.publish", "bus.emit"),
        propagatedEffect("x-acme:create", "prisma.invoice.create"),
      ),
      caller(
        propagatedEffect("db.write", "prisma.invoice.create"),
        propagatedEffect("event.publish", "bus.emit"),
      ),
    ],
    [
      "the same reorder beside a local effect of the caller's own",
      caller(
        localEffect("time.now", "Date.now", 4),
        propagatedEffect("event.publish", "bus.emit"),
        propagatedEffect("x-acme:create", "prisma.invoice.create"),
      ),
      caller(
        localEffect("time.now", "Date.now", 4),
        propagatedEffect("db.write", "prisma.invoice.create"),
        propagatedEffect("event.publish", "bus.emit"),
      ),
    ],
    [
      "one propagated target reaching the caller under two ids",
      caller(
        propagatedEffect("db.write", "prisma.invoice.create"),
        propagatedEffect("x-acme:create", "prisma.invoice.create"),
      ),
      caller(propagatedEffect("db.write", "prisma.invoice.create")),
    ],
    [
      "a propagated target the caller already reaches locally, whatever its id",
      caller(WRITE, propagatedEffect("x-acme:create", "prisma.invoice.create")),
      caller(WRITE),
    ],
    [
      "the Symbols serving a request",
      caller(httpRequestEffect(6, { servedBy: [symbolId("ts:src/server.ts#POST")] })),
      caller(httpRequestEffect(6)),
    ],
  ])("%s", (_what, a, b) => {
    expect(logicFingerprint(a)).toBe(logicFingerprint(b))
  })
})

describe("logicFingerprint moves with", () => {
  it.each<[string, IRSymbol, IRSymbol]>([
    ["the order of rules", body({ rules: [THROW, GUARD] }), body()],
    ["the order of local effects", body({ effects: [PUBLISH, WRITE] }), body()],
    ["a rule's condition", body({ rules: [{ ...GUARD, condition: "amount < 0" }, THROW] }), body()],
    [
      "what a rule's condition was given",
      body({ rules: [{ ...GUARD, given: ["amount = price * 2"] }, THROW] }),
      body({ rules: [{ ...GUARD, given: ["amount = price"] }, THROW] }),
    ],
    [
      "what a condition was given, where that was nothing",
      body({ rules: [{ ...GUARD, given: ["amount = price"] }, THROW] }),
      body(),
    ],
    ["a rule's thrown value", body({ rules: [GUARD, { ...THROW, what: "NotFound" }] }), body()],
    ["a rule's type", body({ rules: [{ ...GUARD, type: "return" }, THROW] }), body()],
    [
      "a rule's loop kind",
      body({ rules: [rule({ type: "loop", loopKind: "for" })] }),
      body({ rules: [rule({ type: "loop", loopKind: "while" })] }),
    ],
    [
      "a rule's expression",
      body({ rules: [rule({ type: "return", expr: "invoice" })] }),
      body({ rules: [rule({ type: "return", expr: "receipt" })] }),
    ],
    [
      "an effect's target",
      body({ effects: [{ ...WRITE, target: "prisma.customer.create" }, PUBLISH] }),
      body(),
    ],
    [
      "an added effect",
      body({ effects: [WRITE, PUBLISH, localEffect("fs.write", "fs.writeFileSync", 12)] }),
      body(),
    ],
    [
      "a propagated effect, even when it is the caller's only one",
      caller(propagatedEffect("db.write", "prisma.invoice.create")),
      caller(),
    ],
    [
      "a request's method",
      caller(httpRequestEffect(6, { method: "DELETE" })),
      caller(httpRequestEffect(6)),
    ],
    [
      "a request's path",
      caller(httpRequestEffect(6, { path: "/api/archive/*" })),
      caller(httpRequestEffect(6)),
    ],
    [
      "a request's protocol",
      caller(httpRequestEffect(6, { protocol: "trpc" })),
      caller(httpRequestEffect(6)),
    ],
    [
      "a request read where none was",
      caller(httpRequestEffect(6)),
      caller(localEffect("network.http", "fetch", 6)),
    ],
    [
      "a clause an effect lost",
      body({ effects: [{ ...WRITE, clauses: ["where.id"] }] }),
      body({ effects: [{ ...WRITE, clauses: ["where.id", "where.userId"] }] }),
    ],
    [
      "one of two equal clauses lost",
      body({ effects: [{ ...WRITE, clauses: ["where"] }] }),
      body({ effects: [{ ...WRITE, clauses: ["where", "where"] }] }),
    ],
    [
      "clauses read where none were",
      body({ effects: [{ ...WRITE, clauses: ["where.id"] }] }),
      body({ effects: [WRITE] }),
    ],
    ["an added middleware", body({ middleware: ["requireAdmin"] }), body()],
    [
      "the order of middleware",
      body({ middleware: ["audit", "requireAdmin"] }),
      body({ middleware: ["requireAdmin", "audit"] }),
    ],
    [
      "a middleware's name",
      body({ middleware: ['requireRole("user")'] }),
      body({ middleware: ['requireRole("admin")'] }),
    ],
    [
      "the whitespace in a middleware name as the IR holds it",
      body({ middleware: ['requireRole("a  b")'] }),
      body({ middleware: ['requireRole("a b")'] }),
    ],
  ])("%s", (_what, a, b) => {
    expect(logicFingerprint(a)).not.toBe(logicFingerprint(b))
  })
})

describe("logicNamesNothing", () => {
  const withRules = (...rules: Rule[]) => makeSymbol("ts:src/a.ts#foo", { rules })

  it.each<[string, IRSymbol]>([
    ["a body with no rules and no effects", withRules()],
    ["a loop", withRules(rule({ type: "loop", loopKind: "for" }))],
    [
      "a loop with its header",
      withRules(rule({ type: "loop", loopKind: "for", condition: "const item of items" })),
    ],
    [
      "declared values alone",
      withRules(
        rule({ type: "value", expr: "5000" }),
        rule({ type: "value", expr: 'Red = "red"' }),
      ),
    ],
    [
      "a branch beside a declared value",
      withRules(rule({ type: "value", expr: "0" }), rule({ type: "branch", condition: "debug" })),
    ],
    ["a try", withRules(rule({ type: "try" }))],
    [
      "a deferred call beside a goroutine",
      withRules(
        rule({ type: "defer", expr: "mu.Unlock()" }),
        rule({ type: "spawn", expr: "run(…)" }),
      ),
    ],
    ["an error handed on", withRules(rule({ type: "propagate", expr: "fs::read_to_string(…)?" }))],
    [
      "a throw and a switch given nothing",
      withRules(rule({ type: "throw", what: "" }), rule({ type: "switch", condition: "" })),
    ],
    ["a try at any line", withRules(rule({ type: "try", line: 40 }))],
    ["a middleware alone", makeSymbol("ts:src/a.ts#foo", { middleware: ["requireAdmin"] })],
    [
      "effects of the platform's alone",
      caller(
        localEffect("time.now", "Date", 1),
        localEffect("env.read", "process.env.NODE_ENV", 2),
        propagatedEffect("fs.read", "fs.readFile"),
      ),
    ],
  ])("holds for %s", (_what, symbol) => {
    expect(logicNamesNothing(symbol)).toBe(true)
  })

  const loop = rule({ type: "loop", loopKind: "for" })

  it.each<[string, IRSymbol]>([
    ["a rule carrying a condition", withRules(loop, rule({ type: "guard", condition: "!id" }))],
    ["a rule carrying a thrown value", withRules(loop, rule({ type: "throw", what: "Error" }))],
    ["a rule carrying an expression", withRules(loop, rule({ type: "return", expr: "a + b" }))],
    [
      "a branch beside a guard",
      withRules(
        rule({ type: "branch", condition: "debug" }),
        rule({ type: "guard", condition: "!id" }),
      ),
    ],
    ["a local effect", caller(WRITE)],
    [
      "one beside an effect of the platform's",
      caller(localEffect("random", "Math.random", 1), WRITE),
    ],
    ["a propagated effect alone", caller(propagatedEffect("db.write", "prisma.invoice.create"))],
  ])("fails on %s", (_what, symbol) => {
    expect(logicNamesNothing(symbol)).toBe(false)
  })
})

describe("logicShapeFingerprint", () => {
  const withRules = (...rules: Rule[]) => makeSymbol("ts:src/a.ts#foo", { rules })
  const value = (expr: string) => rule({ type: "value", expr })

  it.each<[string, IRSymbol, IRSymbol]>([
    ["a declared value that changed", withRules(value("5000")), withRules(value("10000"))],
    [
      "an enum that gained a member",
      withRules(value("Admin"), value("Guest")),
      withRules(value("Admin"), value("Guest"), value("Owner")),
    ],
    [
      "a branch whose condition changed",
      withRules(rule({ type: "branch", condition: "enabled" })),
      withRules(rule({ type: "branch", condition: "!enabled" })),
    ],
    [
      "a loop whose header changed",
      withRules(rule({ type: "loop", loopKind: "for", condition: "const x of xs" })),
      withRules(rule({ type: "loop", loopKind: "for", condition: "const y of ys" })),
    ],
  ])("is one shape across %s", (_what, before, after) => {
    expect(logicFingerprint(before)).not.toBe(logicFingerprint(after))
    expect(logicShapeFingerprint(before)).toBe(logicShapeFingerprint(after))
  })

  it.each<[string, IRSymbol, IRSymbol]>([
    [
      "a loop of another kind",
      withRules(rule({ type: "loop", loopKind: "for" })),
      withRules(rule({ type: "loop", loopKind: "while" })),
    ],
    [
      "rules in another order",
      withRules(rule({ type: "try" }), rule({ type: "loop", loopKind: "for" })),
      withRules(rule({ type: "loop", loopKind: "for" }), rule({ type: "try" })),
    ],
    [
      "another middleware",
      makeSymbol("ts:src/a.ts#foo", { middleware: ["requireUser"] }),
      makeSymbol("ts:src/a.ts#foo", { middleware: ["requireAdmin"] }),
    ],
  ])("tells apart %s", (_what, before, after) => {
    expect(logicShapeFingerprint(before)).not.toBe(logicShapeFingerprint(after))
  })
})
