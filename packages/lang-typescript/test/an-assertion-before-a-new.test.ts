import { describe, expect, it } from "vitest"
import { idsOf, namesOf, normalizedOf, readingOf, walkFirstSymbol, walksOf } from "./fixtures/ctx"

const bodyOf = (body: string) => `export function f(s: string) {\n  ${body}\n}\n`

/** What extraction and a walk say of the Symbols a source declares, their canonical text included. */
async function everythingOf(source: string) {
  const walks = await walksOf(source)
  return {
    reading: await readingOf(source),
    normalized: await Promise.all((await idsOf(source)).map((id) => normalizedOf(source, id))),
    calls: [...walks.values()].map((walk) => walk.calls),
  }
}

describe("a `<T>` before a chain written on a `new` asserts what the chain ends in", () => {
  it.each([
    ["a call", "return <Q>new A(s).m(s)", "return <Q>(new A(s).m(s))"],
    ["a chain of calls", "return <Q>new A(s).m().n(s)", "return <Q>(new A(s).m().n(s))"],
    ["a member", "return <Q>new A(s).b.c", "return <Q>(new A(s).b.c)"],
    ["a subscript", 'return <Q>new A(s)["b"].m()', 'return <Q>(new A(s)["b"].m())'],
    ["an optional call", "return <Q>new A(s).m?.()", "return <Q>(new A(s).m?.())"],
    ["a call past a `!`", "return <Q>new A(s)!.m(s)", "return <Q>(new A(s)!.m(s))"],
    ["a chain ending in a `!`", "return <Q>new A(s).m()!", "return <Q>(new A(s).m()!)"],
    [
      "a call with type arguments",
      "return <Q>new A<T>(s).m<T>(s)",
      "return <Q>(new A<T>(s).m<T>(s))",
    ],
    ["a tagged template", "return <Q>new A(s).m`x`", "return <Q>(new A(s).m`x`)"],
    ["a nested assertion", "return <Q><R>new A(s).m()", "return <Q>(<R>(new A(s).m()))"],
    [
      "one asserted chain in another's arguments",
      "return <Q>new A(<R>new B(s).n()).m()",
      "return <Q>(new A(<R>(new B(s).n())).m())",
    ],
    [
      "a held value",
      "const t = <Q>new A(s).m()\n  t.run()",
      "const t = <Q>(new A(s).m())\n  t.run()",
    ],
    ["a value called on in place", "(<Q>new A(s).m()).n()", "(<Q>(new A(s).m())).n()"],
    ["an operand", "return !<Q>new A(s).m()", "return !<Q>(new A(s).m())"],
    ["the base of a power", "return (<Q>new A(s).m()) ** 2", "return (<Q>(new A(s).m())) ** 2"],
    ["the left of an `as`", "return <Q>new A(s).m() as R", "return <Q>(new A(s).m()) as R"],
    ["a condition", "if (<Q>new A(s).m()) return", "if (<Q>(new A(s).m())) return"],
    ["a thrown value", "throw <Q>new A(s).m()", "throw <Q>(new A(s).m())"],
    [
      "a comment beside the type",
      "return <Q>/* c */ new A(s).m()",
      "return <Q>/* c */ (new A(s).m())",
    ],
    [
      "a chain over lines",
      "return <Q>new A(s)\n    .m()\n    .n()",
      "return <Q>(new A(s)\n    .m()\n    .n())",
    ],
  ])("reads %s as it reads it in parentheses", async (_label, bare, parenthesized) => {
    const read = await everythingOf(bodyOf(bare))
    expect(read).toEqual(await everythingOf(bodyOf(parenthesized)))
    expect(read.normalized.join()).toContain("(type_assertion (type_arguments")
  })

  it.each([
    [
      "an arrow's body",
      "export const f = (s: string) => <Q>new A(s).m()",
      "export const f = (s: string) => <Q>(new A(s).m())",
    ],
    ["a const's value", "export const x = <Q>new A(1).m()", "export const x = <Q>(new A(1).m())"],
    [
      "a const's value handed a function",
      "export const x = <Q>new A(1).m(() => { inner() })",
      "export const x = <Q>(new A(1).m(() => { inner() }))",
    ],
    [
      "a default export",
      "export default <Q>new A(1).m(() => { inner() })",
      "export default <Q>(new A(1).m(() => { inner() }))",
    ],
    [
      "a field's initializer",
      "export class C {\n  x = <Q>new A(1).m()\n  y() { return this.x.n() }\n}",
      "export class C {\n  x = <Q>(new A(1).m())\n  y() { return this.x.n() }\n}",
    ],
    [
      "a parameter's default",
      "export function f(q = <Q>new A(1).m()) { return q.n() }",
      "export function f(q = <Q>(new A(1).m())) { return q.n() }",
    ],
  ])("reads %s as it reads it in parentheses", async (_label, bare, parenthesized) => {
    expect(await everythingOf(`${bare}\n`)).toEqual(await everythingOf(`${parenthesized}\n`))
  })

  const REGISTERED = ["<computed>.get", "Hono"]
  const HANDLED = ["c.text", "load"]
  it.each([
    ["a const", "export const routes = $", { routes: [...REGISTERED, ...HANDLED] }],
    ["an awaited const", "export const routes = await $", { routes: [...REGISTERED, ...HANDLED] }],
    ["a default export", "export default $", { "<default>": [...REGISTERED, ...HANDLED] }],
    [
      "a static field",
      "export class K {\n  static routes = $\n}",
      { K: REGISTERED, "K::routes": HANDLED },
    ],
  ])(
    "keeps the calls of %s whose value it asserts, as an `as` does",
    async (_label, holder, expected) => {
      const chain = 'new Hono().get("/users", (c) => c.text(load()))'
      for (const value of [
        `<Hono>${chain}`,
        `<Hono>(${chain})`,
        `<Hono><unknown>${chain}`,
        `(${chain} as Hono)`,
      ]) {
        const walks = await walksOf(holder.replace("$", () => value))
        const targets = [...walks].map(([id, walk]) => [
          id.slice(id.indexOf("#") + 1),
          walk.calls.map(({ target }) => target),
        ])
        expect(Object.fromEntries(targets), value).toEqual(expected)
      }
    },
  )

  it("keeps the `return` rule and names the class the chain starts from", async () => {
    const { calls, rules } = await walkFirstSymbol(bodyOf("return <Q>new A(s).m(s)"))
    expect(rules).toMatchObject([{ type: "return", expr: "<Q> new A(s).m(s)" }])
    expect(calls).toMatchObject([{ target: "<computed>.m", receiverType: "A" }, { target: "A" }])
  })

  it.each([
    ["an awaited value", "await <Q>new A(s).m()", "await <Q>(new A(s).m())"],
    ["a returned awaited value", "return await <Q>new A(s).m()", "return await <Q>(new A(s).m())"],
    ["a member of one", "return (await <Q>new A(s).m()).n", "return (await <Q>(new A(s).m())).n"],
  ])("awaits the chain in %s", async (_label, bare, parenthesized) => {
    const [read, expected] = await Promise.all(
      [bare, parenthesized].map((b) => everythingOf(bodyOf(b))),
    )
    expect(read?.normalized).toEqual(expected?.normalized)
    expect(read?.reading[0]?.rules).toEqual(expected?.reading[0]?.rules)
    expect(read?.calls[0]).toMatchObject([
      { target: "<computed>.m", receiverType: "A", inAwait: true },
      { target: "A", inAwait: false },
    ])
  })

  it("keeps the assertion on the `new` where parentheses hold the two alone", async () => {
    const source = bodyOf("return (<Q>new A(s)).m()")
    const { calls, rules } = await walkFirstSymbol(source)
    expect(rules).toEqual([])
    expect(calls[0]).not.toHaveProperty("receiverType")
    expect(await normalizedOf(source, "ts:src/a.ts#f")).not.toBe(
      await normalizedOf(bodyOf("return <Q>new A(s).m()"), "ts:src/a.ts#f"),
    )
  })

  it("registers no route through an asserted chain", async () => {
    const source = (statement: string) => `${statement}\nexport function handler() {}\n`
    const bare = await namesOf(source('<Q>new Hono().get("/users", handler)'))
    expect(bare).toEqual(await namesOf(source('<Q>(new Hono().get("/users", handler))')))
    expect(bare).toEqual(["<module>", "handler"])
  })
})
