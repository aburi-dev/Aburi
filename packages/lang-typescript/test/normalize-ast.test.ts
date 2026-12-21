import { describe, expect, it } from "vitest"
import { normalizeAst } from "../src/index"
import { BACKSLASH, classOf, normalizedOf, symbolsOf } from "./fixtures/ctx"

async function normalizeFirstSymbol(source: string): Promise<string> {
  const [target] = await symbolsOf(source)
  if (target === undefined) throw new Error("no symbols in fixture")
  return normalizeAst(target)
}

const fn = (body: string) => `export function f(a: any, b: any, x: any, v: any) { ${body} }`

describe("normalizeAst — what a formatter or a reviewer's eye would not call a change", () => {
  it.each([
    ["a comment in the body", fn("return 1"), fn("/* note */ return 1")],
    ["an HTML-like comment in the body", fn("return 1"), fn("\n<!-- note\nreturn 1")],
    ["a stray token error recovery skips", fn("save(a); return 1"), fn("save(a); ) return 1")],
    ["a comment beside text recovery skips", fn("save(a b)"), fn("save(a /* c */ b)")],
    ["a stray `)` beside a union's leading `|`", "export type T = | A", "export type T = | ) A"],
    [
      "a stray `)` beside an intersection's leading `&`",
      "export type T = & A",
      "export type T = & ) A",
    ],
    [
      "a stray `)` in a function's head",
      "export function f(): T {}",
      "export function f(): T ) {}",
    ],
    ["the spacing in a run recovery cannot lex", fn("save(a # # b)"), fn("save(a #   # b)")],
    ["a line break in a run recovery cannot lex", fn("save(a # # b)"), fn("save(a #\n# b)")],
    [
      "the spacing between backslashes recovery cannot lex",
      fn(`save(a ${BACKSLASH} ${BACKSLASH} b)`),
      fn(`save(a ${BACKSLASH}  ${BACKSLASH} b)`),
    ],
    ["a comment in a run recovery cannot lex", fn("save(a # # b)"), fn("save(a # /* c */ # b)")],
    [
      "whitespace and indentation",
      "export function f(){return 1}",
      "export function f() {\n  return 1\n}",
    ],
    ["single against double quotes", fn("save('x')"), fn('save("x")')],
    ["a trailing comma in a call", fn("save(a, b)"), fn("save(a, b,)")],
    ["a trailing comma in an array", fn("save([a, b])"), fn("save([a, b,])")],
    ["optional semicolons", fn("save(a); save(b);"), fn("save(a)\n save(b)")],
    ["a comment where an array hole is", fn("save([/* skip */, x])"), fn("save([, x])")],
    [
      "a trailing comma after the last parameter",
      fn("return 1"),
      fn("return 1").replace("v: any)", "v: any,)"),
    ],
    [
      "parentheses around the lone parameter of an arrow in the body",
      fn("return a.map(x => x.id)"),
      fn("return a.map((x) => x.id)"),
    ],
    [
      "a comment in an empty parameter list",
      "export function f() { go() }",
      "export function f(/* none */) { go() }",
    ],
    ["a union's leading `|`", "export type U = A | B | C", "export type U =\n  | A\n  | B\n  | C"],
    [
      "a comment after a union's leading `|`",
      "export type U = A | B",
      "export type U =\n  | /* c */ A\n  | B",
    ],
    ["an intersection's leading `&`", "export type I = A & B", "export type I =\n  & A\n  & B"],
    [
      "interface member separators",
      "export interface I { a: string; b: number }",
      "export interface I { a: string, b: number }",
    ],
    [
      "parentheses around a binding's function",
      "export const f = () => 1",
      "export const f = (() => 1)",
    ],
    [
      "a binding's annotation broken over lines",
      "export const h: (a: number) => number = (a) => a",
      "export const h: (\n  a: number,\n) => number = (a) => a",
    ],
  ])("leaves the string as it was for %s", async (_label, before, after) => {
    expect(await normalizeFirstSymbol(after)).toBe(await normalizeFirstSymbol(before))
  })
})

describe("normalizeAst — what changes the string", () => {
  it.each([
    ["a statement added", fn("return 1"), fn("const y = 0; return 1")],
    [
      "an identifier renamed",
      "export function f(x: number) { return x }",
      "export function f(y: number) { return y }",
    ],
    ["a literal's value", fn("return 1"), fn("return 2")],
    ["a binary operator", fn("const t = a + b; save(t)"), fn("const t = a - b; save(t)")],
    ["a logical operator", fn("audit(a && b)"), fn("audit(a || b)")],
    ["a comparison", fn("track(x === null)"), fn("track(x !== null)")],
    [
      "a loop bound",
      fn("for (let i = 0; i < x.length; i++) {}"),
      fn("for (let i = 0; i <= x.length; i++) {}"),
    ],
    ["a unary operator", fn("send(!x)"), fn("send(-x)")],
    ["an update operator", fn("a++"), fn("a--")],
    ["nullish against logical or", fn('save(v ?? "x")'), fn('save(v || "x")')],
    ["a condition without an early exit", fn("if (a > 0) go()"), fn("if (a < 0) go()")],
    ["an augmented assignment", fn("a += b"), fn("a -= b")],
    ["`let` against `const`", fn("let i = 0; use(i)"), fn("const i = 0; use(i)")],
    ["`for…in` against `for…of`", fn("for (const k in x) use(k)"), fn("for (const k of x) use(k)")],
    ["a primitive type in an assertion", fn("save(x as string)"), fn("save(x as number)")],
    [
      "a union against an intersection, each with a leading operator",
      "export type U =\n  | A\n  | B",
      "export type U =\n  & A\n  & B",
    ],
    [
      "a concise arrow's operator",
      "export const add = (a: number, b: number) => a + b",
      "export const add = (a: number, b: number) => a - b",
    ],
    [
      "an accessibility modifier",
      "export class C { private secret = 1 }",
      "export class C { public secret = 1 }",
    ],
    [
      "a field's primitive type",
      "export class C { count: number }",
      "export class C { count: string }",
    ],
    ["`static`", "export class C { y = 2 }", "export class C { static y = 2 }"],
    ["`readonly`", "export class C { y = 2 }", "export class C { readonly y = 2 }"],
    [
      "`async` on a method",
      "export class C { async m() { go() } }",
      "export class C { m() { go() } }",
    ],
    [
      "an optional property",
      "export interface I { a?: string }",
      "export interface I { a: string }",
    ],
    ["a definite assignment", "export class C { x!: number }", "export class C { x: number }"],
    [
      "`declare` on a field",
      "export class C { declare y: number }",
      "export class C { y: number }",
    ],
    [
      "a leading hole in a destructuring pattern",
      fn("const [, token] = a.split(' '); use(token)"),
      fn("const [token] = a.split(' '); use(token)"),
    ],
    [
      "the key a destructured parameter reads",
      "export function pick({ a: b }: any) { return b }",
      "export function pick({ c: b }: any) { return b }",
    ],
    [
      "a leading hole in an array parameter",
      "export function second([, b]: any[]) { return b }",
      "export function second([b]: any[]) { return b }",
    ],
    [
      "a parameter's default value",
      "export function f(limit = 20) { use(limit) }",
      "export function f(limit = 10) { use(limit) }",
    ],
    [
      "a lone arrow parameter's name",
      "export const pick = x => use",
      "export const pick = y => use",
    ],
    ["a hole between elements", fn("save([1, , 3])"), fn("save([1, 3])")],
    ["a name recovery skips in a union", "export type T = | A B", "export type T = | X B"],
    ["a name recovery skips in a call", fn("save(a b)"), fn("save(a c)")],
    ["a character recovery cannot place", fn("save(a # b)"), fn("save(a ## b)")],
    [
      "a name recovery skips in a return type",
      "export function f(): Map<A B, C> {}",
      "export function f(): Map<A X, C> {}",
    ],
    [
      "a name recovery skips in type parameters",
      "export function f<T U>() {}",
      "export function f<T X>() {}",
    ],
    [
      "a name recovery skips in a class's heritage",
      "export class K extends A B {}",
      "export class K extends A X {}",
    ],
    ["a name recovery skips before a body", "export function f() B {}", "export function f() X {}"],
    ["a hole before a trailing comma", fn("save([x, ,])"), fn("save([x,])")],
    [
      "a binding's type annotation",
      "export const h: (a: number) => number = (a) => a + 1",
      "export const h: (a: string) => number = (a) => a + 1",
    ],
    [
      "a type annotation added to a binding",
      "export const h = (a: number) => a",
      "export const h: H = (a: number) => a",
    ],
    [
      "the type a binding's function is asserted as",
      "export const g = ((a) => 1) as ByNumber",
      "export const g = ((a) => 1) as ByString",
    ],
    [
      "the type a binding's function satisfies",
      "export const g = ((a) => 1) satisfies ByNumber",
      "export const g = ((a) => 1) satisfies ByString",
    ],
    [
      "`as` against `satisfies` on a binding's function",
      "export const g = ((a) => 1) as ByNumber",
      "export const g = ((a) => 1) satisfies ByNumber",
    ],
    [
      "a non-null assertion on a binding's function",
      "export const g = (() => 1)",
      "export const g = (() => 1)!",
    ],
    ["`let` against `const` on a binding", "export let k = () => 1", "export const k = () => 1"],
    ["`var` against `let` on a binding", "export var k = () => 1", "export let k = () => 1"],
  ])("tells %s", async (_label, before, after) => {
    expect(await normalizeFirstSymbol(after)).not.toBe(await normalizeFirstSymbol(before))
  })
})

describe("normalizeAst — the shape of the string", () => {
  it("leaves out a node the parser inserted, so a broken body does not read like its repair", async () => {
    expect(await normalizeFirstSymbol(fn("save(a + )"))).toContain(
      '(binary_expression (identifier "a") "+")',
    )
  })

  it("describes a function with no parameters by its body alone", async () => {
    const [symbol] = await symbolsOf("export function f() { go() }")
    if (symbol?.bodyNode == null) throw new Error("function body missing")

    expect(normalizeAst(symbol)).toBe(normalizeAst({ ...symbol, fullNode: symbol.bodyNode }))
  })

  it("reads each parameter list of an overload set once, an overload's within its signature", async () => {
    const normalized = await normalizeFirstSymbol(
      "export function parse(a: string): C\nexport function parse(a: any): any { return a }",
    )

    expect(normalized.match(/\(formal_parameters /g)).toHaveLength(2)
  })

  it("reads a member's own modifiers after its body and its parameter list", async () => {
    const id = "ts:src/a.ts#C.m"
    const plain = await normalizedOf(classOf("  m(x: number) { go() }"), id)

    expect(await normalizedOf(classOf("  override m?(x: number) { go() }"), id)).toBe(
      `${plain} (override_modifier "override") "?"`,
    )
  })

  const method = (head: string) => `  ${head}m(x: number) { go() }`
  const field = (head: string, value = "") => `  ${head}m = ${value}(x: number) => { go() }`

  it.each([
    ["an accessibility modifier on a method", method(""), method("private "), "C.m"],
    ["`static` on a method", method(""), method("static "), "C::m"],
    ["`async` on a method", method(""), method("async "), "C.m"],
    ["`*` on a method", method(""), method("*"), "C.m"],
    ["a decorator on a method", method(""), method("@Dec() "), "C.m"],
    ["an accessibility modifier on a field", field(""), field("private "), "C.m"],
    ["`static` on a field", field(""), field("static "), "C::m"],
    ["`async` on a field's function", field(""), field("", "async "), "C.m"],
    ["a decorator on a field", field(""), field("@Dec() "), "C.m"],
  ])(
    "leaves a member's string as it was for %s, which another axis or the id reads",
    async (_label, plain, marked, id) => {
      expect(await normalizedOf(classOf(marked), `ts:src/a.ts#${id}`)).toBe(
        await normalizedOf(classOf(plain), "ts:src/a.ts#C.m"),
      )
    },
  )

  it.each([
    [
      "a field's",
      classOf("  m = (() => { go() }) as A"),
      classOf("  m = (() => { go() }) as B"),
      "C.m",
    ],
    [
      "an object entry's",
      "export const api = { m: (() => { go() }) as A }",
      "export const api = { m: (() => { go() }) as B }",
      "api.m",
    ],
  ])("tells the type %s function is asserted as", async (_label, before, after, id) => {
    const symbolId = `ts:src/a.ts#${id}`

    expect(await normalizedOf(after, symbolId)).not.toBe(await normalizedOf(before, symbolId))
  })

  it("keeps the tokens a formatter owns out, and every other token in", async () => {
    const source = `export function f(a: any, b: any) { save(a, [, b], { c: 1 }, 'd', \`e\${a}\`, (x: number) => x < 1); }`

    expect(await normalizeFirstSymbol(source)).toBe(
      [
        '(statement_block (expression_statement (call_expression (identifier "save") (arguments',
        ' (identifier "a")',
        ' (array "," (identifier "b"))',
        ' (object (pair (property_identifier "c") ":" (number "1")))',
        ' (string (string_fragment "d"))',
        ' (template_string (string_fragment "e") (template_substitution "${" (identifier "a")))',
        ' (arrow_function (formal_parameters (required_parameter (identifier "x")',
        ' (type_annotation ":" (predefined_type "number"))))',
        ' "=>" (binary_expression (identifier "x") "<" (number "1")))))))',
        " (formal_parameters",
        ' (required_parameter (identifier "a") (type_annotation ":" (predefined_type "any")))',
        ' (required_parameter (identifier "b") (type_annotation ":" (predefined_type "any"))))',
      ].join(""),
    )
  })
})
