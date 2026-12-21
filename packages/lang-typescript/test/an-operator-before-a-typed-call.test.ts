import { describe, expect, it } from "vitest"
import { GRAMMARS, symbolsOf, walkFirstSymbol } from "./fixtures/ctx"

const bodyOf = (body: string) => `export async function f() {\n  ${body}\n}\n`

async function callsIn(body: string, path?: string) {
  return (await walkFirstSymbol(bodyOf(body), path)).calls
}

async function ruleTypesIn(body: string, path?: string) {
  return (await walkFirstSymbol(bodyOf(body), path)).rules.map((rule) => rule.type)
}

const withoutTypeArguments = (body: string) => body.replaceAll(/<(?:T|U|User)>/g, "")

describe("an `await` or operator written before a call with type arguments", () => {
  it.each([
    ["an awaited member call", "await axios.get<User>(url)", "axios.get", true],
    ["an awaited call", "await f<T>(1, 2)", "f", true],
    ["a returned awaited call", "return await x<T>()", "x", true],
    ["a call `void` leaves unawaited", "void f<T>()", "f", false],
    ["a negated call", "if (!g<T>(1)) return", "g", false],
    ["`typeof` a call", "return typeof h<T>()", "h", false],
    ["an awaited negation", "await !f<T>()", "f", false],
    ["a negated `await`", "return !await f<T>()", "f", true],
    ["an awaited call on `this`", "await this.users.findAll<T>()", "this.users.findAll", true],
  ])("names the callee of %s", async (_label, body, target, inAwait) => {
    for (const path of GRAMMARS.filter((each) => !each.endsWith(".js"))) {
      expect(await callsIn(body, path)).toMatchObject([{ target, inAwait }])
    }
  })

  it.each([
    ["an awaited call", "await f<T>(1, 2)"],
    ["a chain on an awaited call", "await a.b<T>().c(x)"],
    ["a chain past a subscript", "await a.b<T>()[0].c()"],
    ["a chain past a `!`", "await a.b<T>()!.c()"],
    ["a typed call ending the chain", "await x.y().z<T>()"],
    ["a chain of typed calls", "await User.findById(id).lean<User>().exec<U>()"],
    ["an awaited call asserted", "await f<T>()!"],
    ["an awaited call read as a value", "const user = (await api.get<User>(url)).data"],
    ["a `void` chain", "void queue.add<T>(job).then(done)"],
    ["a returned awaited call", "return await x<T>()"],
    ["a negated `await`", "return !await f<T>()"],
  ])("reads the calls of %s as it reads them without the type arguments", async (_label, body) => {
    const typed = await callsIn(body)
    expect(typed).toEqual(await callsIn(withoutTypeArguments(body)))
    expect(typed.map((call) => call.target)).not.toContain("<computed>")
  })

  it.each([
    ["a returned awaited call", "return await x<T>()"],
    ["a returned negation", "return !g<T>(1)"],
    ["a returned awaited chain", "return await a.b<T>().c()"],
  ])("writes %s as the rule it writes without the type arguments", async (_label, body) => {
    const typed = await ruleTypesIn(body)
    expect(typed).toEqual(await ruleTypesIn(withoutTypeArguments(body)))
    expect(typed).toContain("return")
  })

  it("registers an awaited typed registration as it registers the untyped one", async () => {
    const source = (call: string) =>
      `import { app } from "./app"\n\n${call}\n\nexport function handler() {}\n`
    const typed = await symbolsOf(source('await app.get<Ctx>("/users", handler)'))
    const untyped = await symbolsOf(source('await app.get("/users", handler)'))
    expect(typed.map((symbol) => symbol.id)).toEqual(untyped.map((symbol) => symbol.id))
    expect(typed.map((symbol) => symbol.id)).toContain("ts:src/a.ts#app__get__$users__d0")
  })
})
