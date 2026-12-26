import { describe, expect, it } from "vitest"
import { GRAMMARS, idsOf, namesOf, readingOf, walkFirstSymbol, walksOf } from "./fixtures/ctx"

const bodyOf = (body: string) => `export async function f() {\n  ${body}\n}\n`

const TYPE_ARGUMENTS = /<(?:T|U|User|Ctx|never)>/g

/** The same source with its type arguments left out, which a row must hold at least one of. */
function untyped(source: string): string {
  const without = source.replaceAll(TYPE_ARGUMENTS, "")
  expect(without).not.toBe(source)
  return without
}

describe.each(GRAMMARS)("in %s, an operator written before a call with type arguments", (path) => {
  it.each([
    ["an awaited member call", "await axios.get<User>(url)", "axios.get", true],
    ["an awaited call", "await f<T>(1, 2)", "f", true],
    ["a returned awaited call", "return await x<T>()", "x", true],
    ["a call `void` leaves unawaited", "void f<T>()", "f", false],
    ["a negated call", "if (!g<T>(1)) return", "g", false],
    ["`typeof` a call", "return typeof h<T>()", "h", false],
    ["an incremented member of a call", "++a.b<T>().c", "a.b", false],
    ["an awaited negation", "await !f<T>()", "f", false],
    ["a negated `await`", "return !await f<T>()", "f", true],
    ["an awaited call on `this`", "await this.users.findAll<T>()", "this.users.findAll", true],
  ])("names the callee of %s", async (_label, body, target, inAwait) => {
    const { calls } = await walkFirstSymbol(bodyOf(body), path)
    expect(calls).toMatchObject([{ target, inAwait }])
  })
})

describe("an operator written before a call with type arguments", () => {
  it.each([
    ["an awaited call", "await f<T>(1, 2)"],
    ["a chain on an awaited call", "await a.b<T>().c(x)"],
    ["a chain on an awaited call over two lines", "await\n    a.b<T>().c()"],
    ["a chain past a subscript", "await a.b<T>()[0].c()"],
    ["a chain past a `!`", "await a.b<T>()!.c()"],
    ["a typed call ending the chain", "await x.y().z<T>()"],
    ["a chain of typed calls", "await User.findById(id).lean<User>().exec<U>()"],
    ["an awaited call asserted", "await f<T>()!"],
    ["an awaited call read as a value", "const user = (await api.get<User>(url)).data"],
    ["a `void` chain", "void queue.add<T>(job).then(done)"],
    ["an incremented member", "++a.b<T>().c"],
    ["a decremented member assigned", "x = --a.b<T>().c"],
    ["stacked operators", "void await f<T>()"],
    ["a returned awaited call", "return await x<T>()"],
    ["a returned negated `await`", "return !await f<T>()"],
    ["a returned negation beside another operand", "return !g<T>(1) || h()"],
    ["a returned awaited call in parentheses", "return (await f<T>()).data + 1"],
    ["a returned negative product", "return -n<T>() * 2"],
    ["a returned `void` in parentheses", "return (void f<T>()) ?? x"],
    ["a returned awaited call beside `??`", "return (await f<T>()) ?? x"],
    ["a member read on a negation", "return (!g<T>(1)).toString()"],
    ["a negation raised to a power", "return (-n<T>()) ** 2"],
  ])("reads %s as it reads it without the type arguments", async (_label, body) => {
    const typed = bodyOf(body)
    const { calls } = await walkFirstSymbol(typed)
    expect(calls).toEqual((await walkFirstSymbol(bodyOf(untyped(body)))).calls)
    expect(calls.map((call) => call.target)).not.toContain("<computed>")
    expect(await readingOf(typed, TYPE_ARGUMENTS)).toEqual(await readingOf(bodyOf(untyped(body))))
  })

  it.each([
    ["a returned awaited call", "return await x<T>()"],
    ["a returned negation", "return !g<T>(1)"],
    ["a returned awaited chain", "return await a.b<T>().c()"],
  ])("keeps the `return` rule of %s", async (_label, body) => {
    const { rules } = await walkFirstSymbol(bodyOf(body))
    expect(rules.map((rule) => rule.type)).toContain("return")
  })

  const statementBeside = (statement: string) =>
    `import { app } from "./app"\n\n${statement}\n\nexport function handler() {}\n`
  const REGISTRATION = "ts:src/a.ts#app__get__$users__d0"

  it.each([
    ["an awaited registration", 'await app.get<Ctx>("/users", handler)', true],
    ["a `void` registration", 'void app.get<Ctx>("/users", handler)', true],
    ["a negated call", '!app.get<Ctx>("/users", handler)', false],
    ["an awaited negation", 'await !app.get<Ctx>("/users", handler)', false],
    ["a `void` of an `await`", 'void await app.get<Ctx>("/users", handler)', false],
    ["an `await` of a `void`", 'await void app.get<Ctx>("/users", handler)', false],
  ])("reads %s as a statement as it reads it untyped", async (_label, statement, registers) => {
    const ids = await idsOf(statementBeside(statement))
    expect(ids).toEqual(await idsOf(statementBeside(untyped(statement))))
    expect(ids.includes(REGISTRATION)).toBe(registers)
  })

  it.each([
    ["an awaited test", 'await test<Ctx>("adds", () => { add() })', true],
    ["a `void` test", 'void it<Ctx>("adds", () => { add() })', false],
    ["a negated test", '!it<Ctx>("adds", () => { add() })', false],
    ["an awaited negation", 'await !test<Ctx>("adds", () => { add() })', false],
  ])("declares a test with %s as it does untyped", async (_label, statement, declares) => {
    const testNames = (written: string) =>
      namesOf(`import { it, test } from "vitest"\n\n${written}\n`, "src/a.test.ts")
    const names = await testNames(statement)
    expect(names).toEqual(await testNames(untyped(statement)))
    expect(names.includes("test__adds")).toBe(declares)
  })

  it.each([
    ["an awaited call", "await mk<T>(() => { inner() })", true],
    ["a negated `await`", "!await mk<T>(() => { inner() })", false],
    ["a `void` of an `await`", "void await mk<T>(() => { inner() })", false],
  ])("holds %s in a const as it does untyped", async (_label, value, walked) => {
    const source = (written: string) => `export const x = ${written}\n`
    const typed = await readingOf(source(value), TYPE_ARGUMENTS)
    expect(typed).toEqual(await readingOf(source(untyped(value))))
    const [walk] = (await walksOf(source(value))).values()
    expect(walk?.calls.map((call) => call.target)).toEqual(walked ? ["mk", "inner"] : [])
  })
})
