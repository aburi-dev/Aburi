import { describe, expect, it } from "vitest"
import type { Symbol as IRSymbol } from "../src/index"
import { constructedClass, constructorsOf, isReachableByName, lastSegment } from "../src/index"

describe("lastSegment", () => {
  it.each([
    ["plain", "plain"],
    ["Cls.method", "method"],
    ["A.B.C.method", "method"],
    ["Cls::static", "static"],
    ["C::Inner.g", "g"],
    ["C::K::s", "s"],
    ["A.C::m", "m"],
    ["C.#v", "#v"],
    ["C::#v", "#v"],
    ["A:::b", ":b"],
    ["<default>", "<default>"],
    ["<module>", "<module>"],
  ])("gives %j the segment %j", (name, segment) => {
    expect(lastSegment(name)).toBe(segment)
  })

  it.each(["", "foo::", "A.", "::", "."])(
    "gives %j, which ends in no segment, the empty string",
    (name) => {
      expect(lastSegment(name)).toBe("")
    },
  )
})

describe("constructedClass", () => {
  const member = (name: string, kind: IRSymbol["kind"]) =>
    ({ id: `ts:src/a.ts#${name}` as IRSymbol["id"], kind }) as const

  it.each([
    ["Invoice.constructor", "ts:src/a.ts#Invoice"],
    ["Billing.Invoice.constructor", "ts:src/a.ts#Billing.Invoice"],
    ["Billing::Invoice.__init__", "ts:src/a.ts#Billing::Invoice"],
  ])("gives the constructor %j the class %j", (name, owner) => {
    expect(constructedClass(member(name, "constructor"))).toBe(owner)
  })

  it.each([
    ["a method", member("Invoice.total", "method")],
    ["a class", member("Billing.Invoice", "class")],
    ["a constructor no class is named for", member("constructor", "constructor")],
  ])("gives %s none", (_, symbol) => {
    expect(constructedClass(symbol)).toBeNull()
  })
})

describe("constructorsOf", () => {
  it("finds each constructor by the class it builds", () => {
    const symbols = [
      { id: "ts:src/a.ts#Invoice" as IRSymbol["id"], kind: "class" },
      { id: "ts:src/a.ts#Invoice.constructor" as IRSymbol["id"], kind: "constructor" },
      { id: "ts:src/a.ts#Receipt.total" as IRSymbol["id"], kind: "method" },
    ] as const
    expect([...constructorsOf(symbols)]).toEqual([
      ["ts:src/a.ts#Invoice", "ts:src/a.ts#Invoice.constructor"],
    ])
  })
})

describe("isReachableByName", () => {
  const visibilities = new Map<string, IRSymbol["visibility"]>([
    ["ts:src/a.ts#Shown", "public"],
    ["ts:src/a.ts#Shown.Inner", "public"],
    ["ts:src/a.ts#Hidden", "internal"],
    ["ts:src/a.ts#Hidden::Inner", "public"],
  ])
  const reachable = (name: string, visibility: IRSymbol["visibility"]) =>
    isReachableByName({ id: `ts:src/a.ts#${name}` as IRSymbol["id"], visibility }, (id) =>
      visibilities.get(id),
    )

  it.each<[string, IRSymbol["visibility"], boolean]>([
    ["run", "public", true],
    ["run", "internal", false],
    ["Shown.run", "public", true],
    ["Shown.run", "protected", false],
    ["Shown.Inner.run", "public", true],
    ["Hidden.run", "public", false],
    ["Hidden::Inner.run", "public", false],
    ["Unrecorded.run", "public", true],
  ])("reads %j, which is %s, as %s", (name, visibility, expected) => {
    expect(reachable(name, visibility)).toBe(expected)
  })
})
