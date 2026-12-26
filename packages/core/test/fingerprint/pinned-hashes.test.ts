import { effect, rule, sig, symbolId } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import {
  apiFingerprint,
  FP_HEX_LENGTH,
  hashCanonicalObject,
  hashRawString,
  logicFingerprint,
  shapeFingerprint,
  syntaxFingerprint,
} from "../../src/index"
import { makeSymbol } from "../fixtures/ir"

describe("fingerprints are pinned across releases", () => {
  it("hashRawString is the first 12 lowercase hex digits of SHA-256", () => {
    expect(FP_HEX_LENGTH).toBe(12)
    expect(hashRawString("{}")).toBe("44136fa355b3")
  })

  it("hashCanonicalObject hashes the compact canonical form, so key order does not matter", () => {
    expect(hashCanonicalObject({ b: 2, a: 1 })).toBe(hashRawString('{"a":1,"b":2}'))
  })

  it("syntaxFingerprint hashes the normalized AST string as written", () => {
    // echo -n '(function_declaration (identifier "foo"))' | sha256sum | cut -c1-12
    expect(syntaxFingerprint('(function_declaration (identifier "foo"))')).toBe("5bae34d2c0a4")
  })

  it("shapeFingerprint hashes the members sorted by name, in their compact canonical form", () => {
    const members = [
      { name: "id", text: "id: string" },
      { name: "amount", text: "amount?: number" },
    ]
    const canonical =
      '[{"name":"amount","text":"amount?: number"},{"name":"id","text":"id: string"}]'
    expect(shapeFingerprint(members)).toBe(hashRawString(canonical))
    expect(shapeFingerprint(members)).toBe("a36992e6f29a")
  })

  it("apiFingerprint of a Symbol with no signature", () => {
    expect(apiFingerprint(makeSymbol("ts:src/a.ts#foo"))).toBe("abf3a0597098")
  })

  it.each([
    ["ts:src/a.ts#foo", ["export-keyword"]],
    ["ts:src/a.ts#foo", ["export-clause:foo"]],
    ["ts:src/a.ts#N.foo", ["export-keyword"]],
  ])("apiFingerprint of %s exported under its own name alone, by %j", (id, derivedBy) => {
    expect(apiFingerprint(makeSymbol(id, { derivedBy }))).toBe("abf3a0597098")
  })

  it.each([
    ["through a renaming clause", "ts:src/a.ts#foo", ["export-clause:GET"], "8da58aea218a"],
    ["as the module's default", "ts:src/a.ts#foo", ["export-default"], "3af36cb9096a"],
    [
      "under names that sort by code unit, `GET` before `default`",
      "ts:src/a.ts#foo",
      ["export-default", "export-clause:GET"],
      "07ab8f88c6b9",
    ],
    ["as an anonymous default export", "ts:src/a.ts#<default>", ["export-default"], "5b92cd2c2540"],
  ])("apiFingerprint of a declaration exported %s", (_, id, derivedBy, hash) => {
    expect(apiFingerprint(makeSymbol(id, { derivedBy }))).toBe(hash)
  })

  it("apiFingerprint of a parameter with no marker, modifier or decorator, absent or written false and empty", () => {
    const withInputs = (inputs: Array<{ name: string; type: string }>) =>
      makeSymbol("ts:src/a.ts#find", { signature: sig({ inputs, outputs: ["User[]"] }) })
    const plain = [
      { name: "query", type: "string" },
      { name: "ids", type: "string[]" },
    ]
    const writtenEmpty = plain.map((input) => ({
      ...input,
      optional: false,
      rest: false,
      modifiers: [],
      decorators: [],
    }))

    expect(apiFingerprint(withInputs(plain))).toBe("a1f625081136")
    expect(apiFingerprint(withInputs(writtenEmpty))).toBe("a1f625081136")
  })

  it("apiFingerprint of a parameter property, its modifiers in source order and its decorators sorted", () => {
    // echo -n '{"decorators":[],"extKind":null,"kind":"method","shortName":"constructor","signature":{"async":false,"generator":false,"inputs":[{"decorators":["Inject(REPO)","Optional()"],"modifiers":["private","readonly"],"type":"Repo"}],"outputs":[],"throws":[],"typeParameters":[]},"visibility":"public"}' | sha256sum | cut -c1-12
    const symbol = makeSymbol("ts:src/a.ts#C.constructor", {
      kind: "method",
      signature: sig({
        inputs: [
          {
            name: "repo",
            type: "Repo",
            modifiers: ["private", "readonly"],
            decorators: ["Optional()", "Inject(REPO)"],
          },
        ],
        outputs: [],
      }),
    })
    expect(apiFingerprint(symbol)).toBe("bc45b2fbdce9")
  })

  it("logicFingerprint of a body with no rules and no effects", () => {
    expect(logicFingerprint(makeSymbol("ts:src/a.ts#foo"))).toBe("a0af04270155")
  })

  it("logicFingerprint of a registration that names its middleware and nothing else", () => {
    // echo -n '{"effects":[],"middleware":["requireAdmin","validate(user)"],"rules":[]}' | sha256sum | cut -c1-12
    const symbol = makeSymbol("ts:src/a.ts#app__get__$users__d0", {
      middleware: ["requireAdmin", "validate(user)"],
    })
    expect(logicFingerprint(symbol)).toBe("5d67296d624b")
  })

  it("logicFingerprint of a body that sends one request", () => {
    // echo -n '{"effects":[{"request":{"method":"DELETE","path":"/api/invoices/*","protocol":"http"},"target":"fetch"}],"rules":[]}' | sha256sum | cut -c1-12
    const symbol = makeSymbol("ts:src/a.ts#removeInvoice", {
      effects: [
        effect({
          id: "network.http",
          target: "fetch",
          plugin: "effects-fetch",
          line: 3,
          request: {
            protocol: "http",
            method: "DELETE",
            path: "/api/invoices/*",
            servedBy: [symbolId("ts:src/server.ts#DELETE")],
          },
        }),
      ],
    })
    expect(logicFingerprint(symbol)).toBe("2b8a02bdf76d")
  })

  it("logicFingerprint of a body whose write names its clauses", () => {
    // echo -n '{"effects":[{"clauses":["where.id","where.userId"],"target":"prisma.order.deleteMany"}],"rules":[]}' | sha256sum | cut -c1-12
    const symbol = makeSymbol("ts:src/a.ts#removeOrder", {
      effects: [
        effect({
          id: "db.write",
          target: "prisma.order.deleteMany",
          plugin: "effects-prisma",
          line: 3,
          clauses: ["where.id", "where.userId"],
        }),
      ],
    })
    expect(logicFingerprint(symbol)).toBe("2742e18c4da4")
  })

  it("logicFingerprint of a body with rules, local effects and propagated ones", () => {
    const symbol = makeSymbol("ts:src/a.ts#foo", {
      rules: [
        rule({ type: "guard", line: 2, condition: "!id" }),
        rule({ type: "throw", line: 3, what: "NotFound" }),
      ],
      effects: [
        effect({ id: "db.write", target: "z.local", plugin: "p", line: 4 }),
        effect({ id: "db.read", target: "m.local", plugin: "p", line: 5 }),
        effect({
          id: "db.write",
          target: "a.propagated",
          plugin: "p",
          propagated: true,
          derivedFrom: ["ts:src/b.ts#g"],
        }),
        effect({
          id: "x-acme:create",
          target: "b.propagated",
          plugin: "p",
          propagated: true,
          derivedFrom: ["ts:src/b.ts#g"],
        }),
      ],
    })
    expect(logicFingerprint(symbol)).toBe("93062ccd3776")
  })
})
