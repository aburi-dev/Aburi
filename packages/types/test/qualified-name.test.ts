import { describe, expect, it } from "vitest"
import type { Symbol as IRSymbol } from "../src/index"
import { constructedClass, lastSegment } from "../src/index"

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
    ({ id: `ts:src/a.ts#${name}` as IRSymbol["id"], name, kind }) as const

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
