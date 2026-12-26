import type { Rule } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { walkFirstSymbol } from "./fixtures/ctx"

/** Each rule as its type and the one text it carries, and a loop's kind after it. */
function described(rules: Rule[]): (string | null)[][] {
  return rules.map((r) => {
    const text = r.condition ?? r.what ?? r.expr
    return r.loopKind === null ? [r.type, text] : [r.type, text, r.loopKind]
  })
}

async function walked(body: string) {
  return walkFirstSymbol(`export function f(x: any, a: any, b: any) { ${body} }`)
}

describe("the rules a body yields", () => {
  it.each([
    [
      "a guard that throws",
      "if (x) throw new E()",
      [
        ["guard", "x"],
        ["throw", "E"],
      ],
    ],
    [
      "a guard that throws past a comment",
      "if (x) throw /* legacy */ new E()",
      [
        ["guard", "x"],
        ["throw", "E"],
      ],
    ],
    [
      "what a thrown class is made with, past a comment and its type arguments",
      'throw new HttpError<Body>(404, /* why */ { code: "missing" },)',
      [["throw", 'HttpError(404, { code: "missing" })']],
    ],
    [
      "a thrown class of a module bound whole",
      "throw new errors.Gone(id)",
      [["throw", "errors.Gone(id)"]],
    ],
    ["a thrown class made with nothing", "throw new E", [["throw", "E"]]],
    ["a literal return", "return 1", []],
    ["a return of a member chain off `this`", "return this.a.b.c", []],
    ["a return of a call", "return foo()", []],
    ["a return of a tagged template with type arguments", "return sql<number>`x`", []],
    [
      "a computed return around a tagged template with type arguments",
      "return 1 + sql<number>`x`",
      [["return", "1 + sql<number> `x`"]],
    ],
    ["a computed return", "return a + b", [["return", "a + b"]]],
    ["an `if` that does not leave early", "if (x) go()", [["branch", "x"]]],
    ["an `if` with an `else`", "if (x) go(); else stop()", [["branch", "x"]]],
    ["a `for` loop", "for (let i = 0; i < 3; i++) {}", [["loop", "let i = 0; i < 3; i++", "for"]]],
    ["a `for` loop with an empty header", "for (;;) {}", [["loop", ";;", "for"]]],
    ["a `for…of` loop", "for (const i of x) {}", [["loop", "const i of x", "for"]]],
    [
      "a `for await…of` loop",
      "for await (const i of x) {}",
      [["loop", "await const i of x", "for"]],
    ],
    ["a `for…in` loop", "for (const k in x) {}", [["loop", "const k in x", "for"]]],
    [
      "a loop whose body holds a comment",
      "for (const i of x) { /* each */ go(i) }",
      [["loop", "const i of x", "for"]],
    ],
    ["a `while` loop", "while (true) {}", [["loop", "true", "while"]]],
    ["a `do` loop", "do {} while (x)", [["loop", "x", "do"]]],
    [
      "a `switch`",
      "switch (x) { case 1: go(); break; default: stop() }",
      [
        ["switch", "x"],
        ["case", "1"],
        ["case", "default"],
      ],
    ],
    [
      "a `switch` whose value a syntax error left out",
      "switch () { case 1: go() }",
      [
        ["switch", ""],
        ["case", "1"],
      ],
    ],
    [
      "a `case` whose value a syntax error left out",
      "switch (x) { case : go(); default: stop() }",
      [
        ["switch", "x"],
        ["case", ""],
        ["case", "default"],
      ],
    ],
    ["a `try`", "try { doThing() } catch {}", [["try", null]]],
  ])("reads %s", async (_label, body, expected) => {
    expect(described((await walked(body)).rules)).toEqual(expected)
  })

  it("records the call a call-only return makes, though it yields no rule", async () => {
    expect((await walked("return foo()")).calls.map((c) => c.target)).toEqual(["foo"])
  })
})

describe("a try statement", () => {
  it.each([
    ["catch (e) { … }", "catch (e) { if (!e) return; errorHandler(e); throw e }"],
    ["catch { … }", "catch { if (!ok) return; errorHandler(); throw failure }"],
  ])("records the calls of `%s` and keeps its rules out", async (_label, clause) => {
    const { calls, rules } = await walked(`try { doThing() } ${clause}`)

    expect(rules.map((r) => r.type)).toEqual(["try"])
    expect(calls.map((c) => c.target)).toEqual(["doThing", "errorHandler"])
  })

  it("walks the finally block like the try block, since it runs on every path", async () => {
    const { calls, rules } = await walked(
      "try { doThing() } finally { if (!held) return; release() }",
    )

    expect(rules.map((r) => r.type)).toEqual(["try", "guard"])
    expect(calls.map((c) => c.target)).toEqual(["doThing", "release"])
  })

  it("takes the try block and the finally block whole, and only the catch clause's calls", async () => {
    const { calls, rules } = await walked(
      "try { a() } catch (e) { if (!e) return; b() } finally { if (x) return; c() }",
    )

    expect(described(rules)).toEqual([
      ["try", null],
      ["guard", "x"],
    ])
    expect(calls.map((c) => c.target)).toEqual(["a", "b", "c"])
  })

  it("records the calls a catch clause would record as a try block, and withholds its rule", async () => {
    const { calls, rules } = await walked("try { return a[g()] } catch (e) { return a[h()] }")

    expect(described(rules)).toEqual([
      ["try", null],
      ["return", "a[g()]"],
    ])
    expect(calls.map((c) => c.target)).toEqual(["g", "h"])
  })

  it("withholds the rules of a finally block nested inside a catch clause", async () => {
    const { calls, rules } = await walked(
      "try { a() } catch (e) { try { b() } finally { if (y) return; c() } }",
    )

    expect(rules.map((r) => r.type)).toEqual(["try"])
    expect(calls.map((c) => c.target)).toEqual(["a", "b", "c"])
  })
})
