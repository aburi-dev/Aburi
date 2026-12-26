import { describe, expect, it } from "vitest"
import { symbolOf } from "./fixtures/ctx"

const signatureOf = async (source: string, id = "ts:src/a.ts#f") =>
  (await symbolOf(source, id)).signature

describe("what a function's signature records", () => {
  it.each([
    ["an async function", "export async function f() {}", { async: true, generator: false }],
    ["an async arrow", "export const f = async (x) => x + 1", { async: true, generator: false }],
    [
      "a parenthesis-free async arrow",
      "export const f = async x => x + 1",
      { async: true, generator: false },
    ],
    ["an arrow that is not async", "export const f = (x) => x + 1", { async: false }],
    ["a generator", "export function* f() {}", { async: false, generator: true }],
    [
      "parameters and a return type",
      "export function f(a: number, b: string): boolean { return true }",
      {
        inputs: [
          { name: "a", type: "number" },
          { name: "b", type: "string" },
        ],
        outputs: ["boolean"],
      },
    ],
    ["no return type", "export function f() {}", { outputs: [] }],
    [
      "each type parameter's text, constraint and default included",
      "export function f<T, K extends Base, V = string>() {}",
      { typeParameters: ["T", "K extends Base", "V = string"] },
    ],
  ])("records %s", async (_label, source, expected) => {
    expect(await signatureOf(source)).toMatchObject(expected)
  })
})

describe("a type is recorded as it reads on one line", () => {
  it.each([
    [
      "a union broken with a leading operator",
      "(\n  provider:\n    | ClassProvider\n    | FactoryProvider,\n) {}",
      ["ClassProvider | FactoryProvider"],
    ],
    [
      "a union broken inside a generic argument",
      "(\n  parts: Array<\n    | A\n    | B\n  >,\n) {}",
      ["Array<A | B>"],
    ],
    ["a union broken inside parentheses", "(xs: (\n  | A\n  | B\n)[]) {}", ["(A | B)[]"]],
    [
      "a leading operator in each of two arguments",
      "(x: Map<| A | B, | C | D>) {}",
      ["Map<A | B, C | D>"],
    ],
    ["an intersection broken after each operator", "(x: A &\n  B &\n  C) {}", ["A & B & C"]],
    ["an intersection with a leading operator", "(): & Base & Extra {}", ["Base & Extra"]],
    ["a type argument list broken over lines", "(m: Map<\n  K,\n  V\n>) {}", ["Map<K, V>"]],
    [
      "a function type's parameters broken with a trailing comma",
      "(handler: (\n  req: Request,\n  res: Response,\n) => void) {}",
      ["(req: Request, res: Response) => void"],
    ],
    ["a tuple broken with a trailing comma", "(pair: [\n  A,\n  B,\n]) {}", ["[A, B]"]],
    ["an object type broken over lines", "(o: {\n  a: A\n  b?: B\n}) {}", ["{ a: A; b?: B }"]],
    ["an object type's members separated by commas", "(o: { a: A, b: B, }) {}", ["{ a: A; b: B }"]],
    ["a type predicate", "(x: unknown): x is | A | B {}", ["unknown", "x is A | B"]],
    ["a function type's return", "(load: () => | A | B) {}", ["() => A | B"]],
    [
      "a type parameter's constraint and default",
      "<T extends | A = | B>() {}",
      ["T extends A = B"],
    ],
    ["a comment between the colon and the type", "(x: /* c */ | A | B) {}", ["A | B"]],
    ["a comment after the leading operator", "(x: | /* c */ A | B) {}", ["A | B"]],
    [
      "a line comment above a broken union",
      "(\n  x:\n    // the class form\n    | A\n    | B,\n) {}",
      ["A | B"],
    ],
    ["a comment inside a type", "(x: A | /* legacy */ B) {}", ["A | B"]],
    ["a comment before a return type", "(): /* c */ Foo {}", ["Foo"]],
    ["a `,` and a `|` inside a string type", '(x: "a, | b" | C) {}', ['"a, | b" | C']],
    [
      "a template literal type's text, each space of it, and its substitution respaced",
      `(x: \`a \${ B }  c\`) {}`,
      [`\`a \${B} \\u0020c\``],
    ],
    ["an operator the parser gave no operand", "(x: |) {}", ["|"]],
  ])("records %s", async (_label, written, recorded) => {
    const signature = await signatureOf(`export function f${written}`)

    expect([
      ...(signature?.typeParameters ?? []),
      ...(signature?.inputs ?? []).map((i) => i.type),
      ...(signature?.outputs ?? []),
    ]).toEqual(recorded)
  })
})

describe("how a type reads without the parameter names TypeScript does not compare", () => {
  it.each([
    [
      "a function type",
      "(cb: (x: string, y?: number) => void) {}",
      "(#1.0: string, #1.1?: number) => void",
    ],
    [
      "a constructor type",
      "(c: new (x: A, ...ys: B[]) => C) {}",
      "new (#1.0: A, ...#1.1: B[]) => C",
    ],
    ["a pattern", "(cb: ({ a }: P) => void) {}", "(#1.0: P) => void"],
    [
      "a `this`, which names nothing",
      "(cb: (this: W, e: E) => void) {}",
      "(this: W, #1.1: E) => void",
    ],
    [
      "a function type in another, which reads a parameter of the outer one",
      "(cb: (x: A) => (y: typeof x.b) => y is C) {}",
      "(#1.0: A) => (#2.0: typeof #1.0.b) => #2.0 is C",
    ],
    [
      "an object type's methods, call and construct signatures and index",
      "(o: { m(a: A): B; (c: C): D; new (e: E): F; [key: string]: G }) {}",
      "{ m(#1.0: A): B; (#1.0: C): D; new (#1.0: E): F; [#1.0: string]: G }",
    ],
    [
      "a tuple's labels",
      "(t: [from: A, to?: B, ...rest: C[]]) {}",
      "[#1.0: A, #1.1?: B, ...#1.2: C[]]",
    ],
    ["a type parameter's constraint", "<F extends (x: A) => B>() {}", "F extends (#1.0: A) => B"],
    ["a predicate on the function's own parameter", "(a: A, b: unknown): b is B {}", "#0.1 is B"],
    ["an assertion on one", "(a: unknown): asserts a {}", "asserts #0.0"],
    ["a `typeof` of one", "(a: A): Promise<typeof a.b<C>> {}", "Promise<typeof #0.0.b<C>>"],
    [
      "a `typeof` beside a tuple's label of the same name",
      "(t: [k: number, v: typeof k]) {}",
      "[#1.0: number, #1.1: typeof k]",
    ],
    [
      "a `typeof` in the constraint of a function type's own type parameter",
      "(p: A, cb: <K extends keyof typeof p>(p: B, k: K) => void) {}",
      "<K extends keyof typeof #0.0>(#1.0: B, #1.1: K) => void",
    ],
    [
      "a `typeof` of what a pattern takes, not of an outer parameter it hides",
      "(a: A, cb: ({ a, b: [, c], ...d }: P) => [typeof a, typeof c, typeof d]) {}",
      "(#1.0: P) => [typeof #1.0.a, typeof #1.0.b[1], typeof #1.0...]",
    ],
    [
      "a `typeof` of what the function's own pattern takes",
      "({ a: { 'b': c } }: A): typeof c {}",
      "typeof #0.0.a.b",
    ],
  ])("writes %s by position", async (_label, written, positional) => {
    const signature = await signatureOf(`export function f${written}`)

    expect(signature?.positionalTypes?.map((entry) => entry.positional)).toEqual([positional])
  })

  it.each([
    ["a type that names no parameter", "(a: Map<A, B>, [b]: [A, B]): Promise<() => void> {}"],
    ["a mapped type, whose key is a type", "(a: { [K in Keys]: A[K] }) {}"],
    ["a `typeof` of a name the module binds", "(a: typeof config): value is A {}"],
    ["a type that shares a parameter's name", "(A: A): ns.A {}"],
    [
      "a type parameter's constraint that reads the module's name a parameter shares",
      "<K extends keyof typeof conf>(conf: A, k: K) {}",
    ],
  ])("says nothing of %s", async (_label, written) => {
    expect(await signatureOf(`export function f${written}`)).not.toHaveProperty("positionalTypes")
  })

  it("lists each text once, beside the type as the signature records it", async () => {
    const signature = await signatureOf(
      "export function f(a: (x: A) => B, b: (x: A) => B): (y: A) => B {}",
    )

    expect(signature?.positionalTypes).toEqual([
      { type: "(x: A) => B", positional: "(#1.0: A) => B" },
      { type: "(y: A) => B", positional: "(#1.0: A) => B" },
    ])
  })
})

describe("what a function throws", () => {
  it.each([
    ["the constructor of `throw new`", "throw new MyError()", ["MyError"]],
    ["past a comment after `throw`", "throw /* legacy */ new MyError()", ["MyError"]],
    ["an identifier the module binds", "throw TIMEOUT", ["TIMEOUT"]],
    ["an identifier nothing binds", "throw unknownError", ["unknownError"]],
    ["the callee of a factory thrown", "throw makeError()", ["makeError"]],
    ["the whole callee of a member factory", "throw errors.gone()", ["errors.gone"]],
    ["nothing for a thrown literal", 'throw "bad"', []],
    ["nothing for a parameter thrown", "throw err", []],
    ["nothing for a `catch` binding thrown", "try { run() } catch (e) { throw e }", []],
    [
      "nothing for a module name a `catch` binding hides",
      "try {} catch (TIMEOUT) { throw TIMEOUT }",
      [],
    ],
    ["nothing for a local thrown", "const gone = new Gone(); throw gone", []],
    ["nothing for a local factory's call", "const make = () => new Gone(); throw make()", []],
    ["nothing for a member of a local", "const errors = load(); throw errors.gone()", []],
    ["nothing for a local class constructed", "class Local extends Error {} throw new Local()", []],
  ])("records %s", async (_label, statement, throws) => {
    const source = `const TIMEOUT = new Error()\nexport function f(err: Error) { ${statement} }`

    expect((await signatureOf(source))?.throws).toEqual(throws)
  })

  it.each([
    [
      "a class an import binds",
      'import { Gone } from "./errors"\nexport function f() { throw new Gone() }',
      "ts:src/a.ts#f",
      ["Gone"],
    ],
    [
      "a class a namespace import holds",
      'import * as errors from "./errors"\nexport function f() { throw new errors.Gone() }',
      "ts:src/a.ts#f",
      ["errors.Gone"],
    ],
    [
      "a chain from an import through a subscript, a `!` and a call",
      'import { errs } from "./errors"\nexport function f(kind: string) { throw errs[kind]!.make()() }',
      "ts:src/a.ts#f",
      ["errs[kind]!.make()"],
    ],
    [
      "a class the module declares",
      "class Gone extends Error {}\nexport function f() { throw new Gone() }",
      "ts:src/a.ts#f",
      ["Gone"],
    ],
    [
      "a factory the module declares",
      "function makeError() { return new Error() }\nexport function f() { throw makeError() }",
      "ts:src/a.ts#f",
      ["makeError"],
    ],
    [
      "a class and a `const` a namespace declares",
      "export namespace N {\n  export class NotFound extends Error {}\n  export const TIMEOUT = new Error()\n  export function f(x: boolean) { if (x) throw new NotFound(); throw TIMEOUT }\n}",
      "ts:src/a.ts#N.f",
      ["NotFound", "TIMEOUT"],
    ],
    [
      "a class's own name in its method",
      "export class E extends Error { m() { throw new E() } }",
      "ts:src/a.ts#E.m",
      ["E"],
    ],
    [
      "a class's own name in its static method",
      "export class E extends Error { static of() { throw new E() } }",
      "ts:src/a.ts#E::of",
      ["E"],
    ],
    [
      "a namespace class's own name in its method",
      "export namespace N {\n  export class C extends Error { m() { throw new C() } }\n}",
      "ts:src/a.ts#N.C.m",
      ["C"],
    ],
    [
      "a chain that starts from `this`",
      "export class C extends B { m() { throw this.make() } }",
      "ts:src/a.ts#C.m",
      ["this.make"],
    ],
    [
      "a chain that starts from `super`",
      "export class C extends B { m() { throw super.make() } }",
      "ts:src/a.ts#C.m",
      ["super.make"],
    ],
    [
      "a chain that starts from a `new` of a module class",
      "class Builder {}\nexport function f() { throw new Builder().code(1).build() }",
      "ts:src/a.ts#f",
      ["new Builder().code(1).build"],
    ],
    [
      "a class expression's own name in its method",
      "export const E = class Err extends Error { m() { throw new Err() } }",
      "ts:src/a.ts#E.m",
      ["Err"],
    ],
    [
      "a chain that starts in parentheses from a name",
      "export function f() { throw new (pick())() }",
      "ts:src/a.ts#f",
      ["(pick())"],
    ],
    [
      "nothing for a chain that starts from no name",
      'export function f(a: any, b: any) { if (a) throw (a || b).fail(); throw "bad".toError() }',
      "ts:src/a.ts#f",
      [],
    ],
    [
      "nothing for a member of a local constructed",
      "export function f() { const errors = load(); throw new errors.Gone() }",
      "ts:src/a.ts#f",
      [],
    ],
    [
      "nothing for a local reached through a subscript, called or constructed",
      "export function f(kind: string, x: boolean) { const fs = load(); if (x) throw fs[kind](); throw new fs[kind]() }",
      "ts:src/a.ts#f",
      [],
    ],
    [
      "nothing for a local reached through a call",
      "export function f(x: boolean) { const errs = load(); const make = load(); if (x) throw errs.get('x').gone(); throw make()() }",
      "ts:src/a.ts#f",
      [],
    ],
    [
      "nothing for a class's own name where the function declares the class",
      "export function f() { class E extends Error { m() { throw new E() } } return E }",
      "ts:src/a.ts#f",
      [],
    ],
    [
      "nothing for a parameter that hides a module name",
      "const TIMEOUT = new Error()\nexport function f(TIMEOUT: Error) { throw TIMEOUT }",
      "ts:src/a.ts#f",
      [],
    ],
    [
      "nothing for a block's own binding of a module name",
      "const TIMEOUT = new Error()\nexport function f(x: boolean) { if (x) { const TIMEOUT = new Error(); throw TIMEOUT } }",
      "ts:src/a.ts#f",
      [],
    ],
  ])("records %s", async (_label, source, id, throws) => {
    expect((await signatureOf(source, id))?.throws).toEqual(throws)
  })

  it("joins what the body throws with what the JSDoc says, once each and sorted", async () => {
    const source = [
      "/** @throws {NotFound} */",
      "export function f(x: any) {",
      "  if (!x) throw new NotFound()",
      "  throw new BadRequest()",
      "}",
    ].join("\n")

    expect((await signatureOf(source))?.throws).toEqual(["BadRequest", "NotFound"])
  })
})
