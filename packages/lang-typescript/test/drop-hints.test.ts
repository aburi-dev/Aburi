import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { classifySymbolDropHint } from "../src/index"
import { classOf, hintOf, makeExtractionCtx, parseErrorsOf, symbolOf } from "./fixtures/ctx"
import { scanWithoutWarnings } from "./fixtures/scan"

const B = (reason: string) => ({ reason, category: "B" })

describe("classifySymbolDropHint", () => {
  it.each([
    ["an interface", "export interface I { total: number }", "I", B("interface (data model)")],
    ["a type alias", "export type T = number", "T", B("type alias")],
    ["an empty function", "export function f() {}", "f", B("empty body")],
    [
      "a function holding only a comment",
      "export function f() { /* later */ }",
      "f",
      B("empty body"),
    ],
    ["a function that only returns a literal", "export function f() { return 1 }", "f", null],
  ])("hints %s", async (_label, source, name, hint) => {
    expect(await hintOf(source, `ts:src/a.ts#${name}`)).toEqual(hint)
  })
})

describe("a class with no method is data", () => {
  it.each([
    ["fields alone", "export class C { total: number = 0 }", B("pure DTO")],
    [
      "static readonly literals",
      "export class C { static readonly PI = 3.14; static readonly E = 2.72 }",
      B("pure constants"),
    ],
    [
      "literals that are only readonly or only static",
      "export class C { readonly A = 1; static B = 'x' }",
      B("pure constants"),
    ],
    [
      "a template and a regex as literals",
      "export class C { static readonly A = `a`; static readonly R = /r/ }",
      B("pure constants"),
    ],
    [
      "signed numbers",
      "export class C { static readonly A = -1; static readonly B = +1.5; static readonly N = -10n }",
      B("pure constants"),
    ],
    [
      "a static readonly field negating a name",
      "export class C { static readonly A = -limit }",
      B("pure DTO"),
    ],
    [
      "a static readonly field inverting a number",
      "export class C { static readonly A = !1 }",
      B("pure DTO"),
    ],
    [
      "a static readonly field holding a call",
      "export class C { static readonly A = make() }",
      B("pure DTO"),
    ],
    [
      "a plain field holding a literal",
      "export class C { static readonly A = 1; b = 2 }",
      B("pure DTO"),
    ],
    [
      "static readonly literals and an index signature",
      "export class C { static readonly A = 1; [key: string]: unknown }",
      B("pure DTO"),
    ],
    ["a method", "export class C { create() { return 1 } }", null],
    [
      "a method in a second declaration of the class",
      "export class C { a = 1 }\nexport class C { m() {} }",
      null,
    ],
  ])("hints a class of %s", async (_label, source, hint) => {
    expect(await parseErrorsOf(source)).toEqual([])
    expect(await hintOf(source, "ts:src/a.ts#C")).toEqual(hint)
  })

  it.each([
    [
      "a class of constants is merged with an interface",
      "export class P { static readonly A = 1 }\nexport interface P { b: string }",
      B("pure constants"),
    ],
    [
      "a DTO is merged with an interface",
      "export class P { a: string = '' }\nexport interface P { m(): void }",
      B("pure DTO"),
    ],
    [
      "an interface is merged with a DTO written after it",
      "export interface P { m(): void }\nexport class P { a: string = '' }",
      B("pure DTO"),
    ],
  ])("reads only the class bodies where %s", async (_label, source, hint) => {
    expect(await hintOf(source, "ts:src/a.ts#P")).toEqual(hint)
  })
})

describe("what a member beside a field makes of the class", () => {
  // Without the semicolon, `id = ''` followed by a line opening with `[` reads as a subscript.
  const FIELD = "  id = '';"

  it.each([
    ["a static block", "static { load() }"],
    ["a getter", "get total() { return 0 }"],
    ["a setter", "set total(n: number) {}"],
    ["a constructor", "constructor() {}"],
  ])("keeps a class of a field and %s", async (_label, member) => {
    const source = classOf(FIELD, `  ${member}`)

    expect(await parseErrorsOf(source)).toEqual([])
    expect(await hintOf(source, "ts:src/a.ts#C")).toBeNull()
  })

  it.each([
    ["an index signature", "[key: string]: unknown"],
    ["a declared field", "declare total: number"],
    ["an auto-accessor", "accessor total = 0"],
    ["a field whose initializer calls", "seed = compute()"],
    ["a field a validation decorator marks", "@IsString() name: string = ''"],
    ["a comment", "// the rest is data"],
  ])("still hints a class of a field and %s as a pure DTO", async (_label, member) => {
    const source = classOf(FIELD, `  ${member}`)

    expect(await parseErrorsOf(source)).toEqual([])
    expect(await hintOf(source, "ts:src/a.ts#C")).toEqual(B("pure DTO"))
  })

  it.each([
    ["a doc comment", "/** the second */"],
    ["a line comment", "// the second"],
    ["a stray semicolon", ";"],
  ])("hints a class of constants and %s as pure constants", async (_label, member) => {
    const source = classOf("  static readonly A = 1", `  ${member}`, "  static readonly B = 2")

    expect(await parseErrorsOf(source)).toEqual([])
    expect(await hintOf(source, "ts:src/a.ts#C")).toEqual(B("pure constants"))
  })
})

describe("an empty constructor", () => {
  it.each([
    ["of no parameters", "constructor() { }", B("empty body")],
    ["of a comment", "constructor() { /* nothing yet */ }", B("empty body")],
    ["written `public`", "public constructor() {}", B("empty body")],
    ["of a plain parameter", "constructor(name: string) {}", null],
    ["of an optional parameter", "constructor(name?: string) {}", null],
    ["of overloads", "constructor(); constructor(name?: string) {}", null],
    ["of a public parameter property", "constructor(public x: number) {}", null],
    ["of a readonly parameter property", "constructor(name: string, readonly x = 1) {}", null],
    ["of an overriding parameter property", "constructor(override x: number) {}", null],
    [
      "of overloads and a parameter property",
      "constructor(); constructor(private x?: number) {}",
      null,
    ],
    ["written `private`", "private constructor() {}", null],
    ["written `protected`", "protected constructor() {}", null],
    ["that is not empty", "constructor() { start() }", null],
  ])("%s", async (_label, member, hint) => {
    const source = classOf(`  ${member}`)

    expect(await parseErrorsOf(source)).toEqual([])
    expect(await hintOf(source, "ts:src/a.ts#C.constructor")).toEqual(hint)
  })

  it.each([
    ["extends another", "class C extends Base { constructor() {} }", null],
    ["extends what a call gives", "class C extends mixin(Base) { constructor() {} }", null],
    ["implements an interface", "class C implements I { constructor() {} }", B("empty body")],
  ])("of a class that %s", async (_label, source, hint) => {
    expect(await hintOf(source, "ts:src/a.ts#C.constructor")).toEqual(hint)
  })
})

describe("a parameter default is code its function carries", () => {
  const workspace = useScratchWorkspace("parameter-default")

  it.each([
    ["a function with a default holding a call", "export function g(x = f()) {}", "g", null],
    ["an arrow with a default holding a call", "export const g = (x = f()) => {}", "g", null],
    ["a method with a default holding a call", "export class C { m(x = f()) {} }", "C.m", null],
    ["a method with a default constructing", "export class C { m(x = new Map()) {} }", "C.m", null],
    [
      "a constructor with a default holding a call",
      "export class C { constructor(x = f()) {} }",
      "C.constructor",
      null,
    ],
    [
      "a field's wrapped function with a default holding a call",
      "export class C { handle = withAuth((x = count()) => {}) }",
      "C.handle",
      null,
    ],
    [
      "a destructured parameter with a default holding a call",
      "export function g({ a = f() } = {}) {}",
      "g",
      null,
    ],
    ["a function with a literal default", "export function g(x = 1) {}", "g", B("empty body")],
    ["a function with an object default", "export function g({ a } = {}) {}", "g", B("empty body")],
    // A parameter's decorator runs where the class is defined, so its call stays on the class.
    [
      "a method with a parameter decorator holding a call",
      "export class C { m(@Inject(t()) x) {} }",
      "C.m",
      B("empty body"),
    ],
  ])("hints an empty body on %s", async (_label, source, name, hint) => {
    expect(await hintOf(source, `ts:src/a.ts#${name}`)).toEqual(hint)
  })

  it("scans the default's call onto the function", async () => {
    await workspace.writeSource(
      "src/a.ts",
      "export function g(x = f()) {}\nfunction f() { return 1 }\n",
    )
    const g = symbolById({ ir: await scanWithoutWarnings(workspace.root) }, "ts:src/a.ts#g")

    expect([g.dropped, g.calls.map((c) => [c.target, c.resolved])]).toEqual([
      false,
      [["f", "ts:src/a.ts#f"]],
    ])
  })
})

describe("scan — a static block is code its class carries", () => {
  const workspace = useScratchWorkspace("static-block")
  const FIELD = "  static items: string[] = []"
  const BLOCK = "  static {\n    prisma.user.deleteMany()\n  }"

  async function scanRegistry(...members: string[]) {
    const source = [
      'import { PrismaClient } from "@prisma/client"',
      "const prisma = new PrismaClient()",
      "",
      "export class Registry {",
      ...members,
      "}",
      "",
    ].join("\n")
    await workspace.writeSource("src/registry.ts", source)
    const registry = symbolById(
      { ir: await scanWithoutWarnings(workspace.root) },
      "ts:src/registry.ts#Registry",
    )
    const { dropped, dropReason, calls } = registry
    return { dropped, dropReason, calls: calls.map((c) => c.target) }
  }

  it.each([
    ["a field and a static block", [FIELD, BLOCK]],
    ["a static block alone", [BLOCK]],
  ])("keeps a class of %s, with the block's calls on it", async (_label, members) => {
    expect(await scanRegistry(...members)).toEqual({
      dropped: false,
      dropReason: null,
      calls: ["prisma.user.deleteMany"],
    })
  })

  it("drops the class of the field alone as a pure DTO", async () => {
    expect(await scanRegistry(FIELD)).toEqual({
      dropped: true,
      dropReason: "pure DTO",
      calls: [],
    })
  })
})

describe("a boundary decorator", () => {
  it.each([
    ["an interface", "export interface I { a: number }", "ts:src/a.ts#I"],
    ["a type alias", "export type T = number", "ts:src/a.ts#T"],
    ["a class of fields", "export class C { a = 1 }", "ts:src/a.ts#C"],
    ["an empty method", "export class C { m() {} }", "ts:src/a.ts#C.m"],
    ["an empty constructor", "export class C { constructor() {} }", "ts:src/a.ts#C.constructor"],
    ["an empty function", "export function f() {}", "ts:src/a.ts#f"],
  ])("keeps %s, which would otherwise be hinted", async (_label, source, id) => {
    const symbol = await symbolOf(source, id)
    const ctx = makeExtractionCtx("src/a.ts", source)
    const boundary = {
      name: "Controller",
      raw: "Controller()",
      arguments: [],
      boundary: true,
      line: 1,
    }

    expect(classifySymbolDropHint(symbol, ctx)).not.toBeNull()
    expect(classifySymbolDropHint({ ...symbol, decorators: [boundary] }, ctx)).toBeNull()
  })
})
