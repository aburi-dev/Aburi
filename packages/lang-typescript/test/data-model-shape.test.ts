import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import type { ShapeMember } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { describeShape } from "../src/index"
import { makeExtractionCtx, symbolOf } from "./fixtures/ctx"
import {
  changedSymbols,
  diffOfEdit,
  diffOfMove,
  pairingOutcome,
  scanWithoutWarnings,
} from "./fixtures/scan"

const workspace = useScratchWorkspace("data-model-shape")

async function scanned(source: string, name: string) {
  await workspace.writeSource("src/a.ts", source)
  return symbolById({ ir: await scanWithoutWarnings(workspace.root) }, `ts:src/a.ts#${name}`)
}

async function shapeOf(source: string, name: string): Promise<ShapeMember[] | undefined> {
  return (await scanned(source, name)).shape
}

const member = (name: string, text: string = name): ShapeMember => ({ name, text })

describe("the shape of a dropped data model", () => {
  it.each([
    ["one line", "export interface I { b: string; a?: number }"],
    ["the members in the other order", "export interface I { a?: number; b: string }"],
    [
      "commas, comments and line breaks",
      "export interface I {\n  // note\n  a?: number,\n  b: string,\n}",
    ],
    ["a quoted key that needs no quotes", 'export interface I { "b": string; a?: number }'],
  ])("reads an interface written with %s as one shape", async (_label, source) => {
    const symbol = await scanned(source, "I")

    expect(symbol.shape).toEqual([member("a", "a?: number"), member("b", "b: string")])
    expect(symbol.fingerprint).toEqual({
      api: "000000000000",
      logic: "000000000000",
      syntax: "000000000000",
      shape: expect.stringMatching(/^[0-9a-f]{12}$/),
    })
  })

  it("names each member an interface writes, and each mark of one without a name", async () => {
    const source =
      'export interface I<T> extends A, B<T> { [k: string]: T; (x: T): void; new (): I<T>; m(): void; get g(): number; "q-x": number }'

    expect(await shapeOf(source, "I")).toEqual([
      member("()", "(x: T): void"),
      member("<>", "<T>"),
      member("[]", "[k: string]: T"),
      member("extends", "extends A"),
      member("extends", "extends B<T>"),
      member("g", "get g(): number"),
      member("m", "m(): void"),
      member("new()", "new (): I<T>"),
      member("q-x", '"q-x": number'),
    ])
  })

  it("reads every declaration of a reopened interface, and an empty one as a shape", async () => {
    expect(
      await shapeOf("export interface I { a: string }\nexport interface I { b: number }", "I"),
    ).toEqual([member("a", "a: string"), member("b", "b: number")])
    expect(await shapeOf("export interface I {}", "I")).toEqual([])
  })

  it.each<[string, string, ShapeMember[]]>([
    ["a union", 'export type T = "a" | "b"', [member('"a"', '| "a"'), member('"b"', '| "b"')]],
    [
      "a union with a leading bar",
      "export type T =\n  | A\n  | B",
      [member("A", "| A"), member("B", "| B")],
    ],
    [
      "an object type",
      "export type T = { x: number, y?: string }",
      [member("x", "x: number"), member("y", "y?: string")],
    ],
    [
      "an intersection",
      "export type T<U> = Base & { y: U }",
      [member("&", "& Base"), member("<>", "<U>"), member("y", "y: U")],
    ],
    [
      "any other value",
      "export type T = (a: string) => void",
      [member("=", "= (a: string) => void")],
    ],
    [
      "parentheses around a type that needs them",
      "export type T = Base & (A | B) | (() => void)",
      [member("(() => void)", "| (() => void)"), member("Base & (A | B)", "| Base & (A | B)")],
    ],
    ["a parenthesized array of a union", "export type T = (A | B)[]", [member("=", "= (A | B)[]")]],
  ])("describes a type alias holding %s", async (_label, source, shape) => {
    expect(await shapeOf(source, "T")).toEqual(shape)
  })

  it.each<[string, string[], ShapeMember[]]>([
    [
      "a union",
      [
        'export type T = "a" | "b" | "c"',
        'export type T = ("a" | "b" | "c")',
        'export type T = "a" | ("b" | "c")',
        'export type T = ("a") | "b" | (("c"))',
      ],
      [member('"a"', '| "a"'), member('"b"', '| "b"'), member('"c"', '| "c"')],
    ],
    [
      "a union holding an intersection",
      ["export type T = A | B & C", "export type T = A | (B & C)"],
      [member("A", "| A"), member("B & C", "| B & C")],
    ],
    [
      "an intersection",
      [
        "export type T = Base & { y: U }",
        "export type T = Base & ({ y: U })",
        "export type T = (Base) & ({ y: U })",
      ],
      [member("&", "& Base"), member("y", "y: U")],
    ],
    [
      "one name",
      ["export type T = A", "export type T = (A)", "export type T = | A", "export type T = & A"],
      [member("=", "= A")],
    ],
  ])(
    "reads %s written with or without parentheses that group nothing as one shape",
    async (_label, sources, shape) => {
      for (const source of sources) expect(await shapeOf(source, "T")).toEqual(shape)
    },
  )

  it.each<[string, string, ShapeMember[]]>([
    [
      "a pure DTO",
      'export class Dto extends Base implements I { @IsInt() amount!: number; note?: string = "" }',
      [
        member("amount", "@IsInt() amount!: number"),
        member("extends", "extends Base"),
        member("implements", "implements I"),
        member("note", 'note?: string = ""'),
      ],
    ],
    [
      "a class of constants",
      "export class Dto { static readonly MAX = 10 }",
      [member("MAX", "static readonly MAX = 10")],
    ],
    [
      "a decorated class of fields beside an index signature",
      "@Entity() export class Dto<T> { [key: string]: unknown; id = 0 }",
      [
        member("<>", "<T>"),
        member("@", "@Entity()"),
        member("[]", "[key: string]: unknown"),
        member("id", "id = 0"),
      ],
    ],
    [
      "a class of fields held by a binding",
      "export const Dto = class { x = 0; y = 0 }",
      [member("x", "x = 0"), member("y", "y = 0")],
    ],
  ])("describes %s by its fields and its heritage", async (_label, source, shape) => {
    expect(await shapeOf(source, "Dto")).toEqual(shape)
  })

  it.each([
    ["an empty function", "export function f() {}"],
    ["a kept function", "export function f() { return g() }"],
    ["a kept class", "export class f { run() { return 1 } }"],
    ["a namespace alone", "export namespace f { export const x = 1 }"],
  ])("gives %s no shape", async (_label, source) => {
    const symbol = await scanned(source, "f")

    expect(symbol.shape).toBeUndefined()
    expect(symbol.fingerprint.shape).toBeUndefined()
  })

  it.each([
    [
      "a namespace",
      'export interface I { a: string }\nexport namespace I { export function create(): I { return { a: "" } } }',
    ],
    [
      "a class of behaviour",
      "export interface I { a: string }\nexport class I { run() { return 1 } }",
    ],
  ])(
    "describes the interface %s merges, beside the fingerprints of the Symbol it keeps",
    async (_label, source) => {
      const symbol = await scanned(source, "I")

      expect(symbol.dropped).toBe(false)
      expect(symbol.shape).toEqual([member("a", "a: string")])
      expect(symbol.fingerprint).toEqual({
        api: expect.not.stringMatching(/^0+$/),
        logic: expect.not.stringMatching(/^0+$/),
        syntax: expect.not.stringMatching(/^0+$/),
        shape: expect.stringMatching(/^[0-9a-f]{12}$/),
      })
    },
  )

  it("does not describe a class of behaviour, whatever dropped it", async () => {
    const source = "export class C { total = 0; run() { return 1 } }"
    const candidate = await symbolOf(source, "ts:src/a.ts#C")

    expect(describeShape(candidate, makeExtractionCtx("src/a.ts", source))).toBeNull()
  })
})

describe("the diff of a data model's members", () => {
  const signature = [
    "export function create(dto: CreateInvoiceDto): Invoice {",
    '  return { id: "1", amount: dto.amount }',
    "}",
  ]

  it("reports each model whose members changed, and leaves the function that names them alone", async () => {
    const diff = await diffOfEdit(
      workspace,
      "src/invoice.ts",
      [
        "export interface Invoice { id: string; amount: number }",
        'export type Status = "draft" | "paid"',
        "export class CreateInvoiceDto { amount!: number; note!: string }",
        ...signature,
      ].join("\n"),
      [
        "export interface Invoice { id: string; amount?: number; currency: string }",
        'export type Status = "draft" | "paid" | "void"',
        "export class CreateInvoiceDto { amount!: number }",
        ...signature,
      ].join("\n"),
    )
    const untouched = { apiChanged: false, logicChanged: false, syntaxChanged: false }
    const none = { added: [], removed: [], modified: [] }

    expect(changedSymbols(diff)).toEqual([
      expect.objectContaining({
        name: "CreateInvoiceDto",
        ...untouched,
        shapeChanged: true,
        shape: { ...none, removed: [member("note", "note!: string")] },
      }),
      expect.objectContaining({
        name: "Invoice",
        ...untouched,
        shapeChanged: true,
        shape: {
          ...none,
          added: [member("currency", "currency: string")],
          modified: [{ name: "amount", before: "amount: number", after: "amount?: number" }],
        },
      }),
      expect.objectContaining({
        name: "Status",
        ...untouched,
        shapeChanged: true,
        shape: { ...none, added: [member('"void"', '| "void"')] },
      }),
    ])
    expect(diff.summary).toMatchObject({ changed: 3, unchanged: 1 })
  })

  it.each([
    [
      "an interface whose members are reordered, separated by commas and commented",
      "export interface I { a: string; b?: number }",
      "export interface I {\n  // the amount\n  b?: number,\n  a: string,\n}",
    ],
    [
      "a union reordered, led by a `|`, and grouped by parentheses that group nothing",
      'export type S = "a" | "b" | { k: "c" }',
      'export type S =\n  | { k: "c" }\n  | ("b")\n  | "a"',
    ],
    [
      "an intersection reordered, with an object type spread over lines",
      "export type X<T> = Base & { y: T; z: string }",
      "export type X<T> = {\n  z: string\n  y: T\n} & (Base)",
    ],
    [
      "a DTO whose fields are reordered, unterminated and their decorators respaced",
      "export class Dto { @IsInt() @Min(1) amount!: number; note?: string = '' }",
      'export class Dto {\n  note?: string = ""\n  @IsInt()\n  @Min( 1 )\n  amount!: number\n}',
    ],
    [
      "an interface a namespace merges, reformatted",
      "export interface I { a: string; b?: number }\nexport namespace I { export const empty = 0 }",
      "export interface I {\n  a: string,\n  // optional\n  b?: number,\n}\nexport namespace I {\n  export const empty = 0\n}",
    ],
  ])("leaves %s unchanged", async (_label, before, after) => {
    const diff = await diffOfEdit(workspace, "src/a.ts", before, after)

    expect(changedSymbols(diff)).toEqual([])
    expect(diff.summary).toMatchObject({ added: 0, removed: 0, changed: 0 })
  })

  it("pairs a moved data model by its name and reports its members", async () => {
    const diff = await diffOfMove(
      workspace,
      { "src/billing/invoice.ts": "export interface Invoice { id: string }" },
      { "src/invoice.ts": "export interface Invoice { id: string; currency: string }" },
    )

    expect(pairingOutcome(diff)).toEqual(["moved+changed Invoice -> Invoice (dropped-weak-match)"])
    expect(diff.symbols[0]).toMatchObject({
      delta: {
        shapeChanged: true,
        shape: { added: [member("currency", "currency: string")], removed: [], modified: [] },
      },
    })
  })

  it("reports the interface a namespace merges as a type change of the namespace", async () => {
    const companion =
      'export namespace Invoice { export function empty(): Invoice { return { id: "" } } }'
    const diff = await diffOfEdit(
      workspace,
      "src/invoice.ts",
      ["export interface Invoice { id: string }", companion].join("\n"),
      ["export interface Invoice { id?: string }", companion].join("\n"),
    )

    expect(changedSymbols(diff)).toEqual([
      expect.objectContaining({
        name: "Invoice",
        apiChanged: false,
        logicChanged: false,
        syntaxChanged: true,
        shapeChanged: true,
        shape: {
          added: [],
          removed: [],
          modified: [{ name: "id", before: "id: string", after: "id?: string" }],
        },
      }),
    ])
  })

  it("pairs the members of one name that kept their text, and the edited one with its own", async () => {
    const diff = await diffOfEdit(
      workspace,
      "src/a.ts",
      "export interface I { get g(): number; set g(v: number) }",
      "export interface I { get g(): string; set g(v: number) }",
    )

    expect(changedSymbols(diff).map(({ shape }) => shape)).toEqual([
      {
        added: [],
        removed: [],
        modified: [{ name: "g", before: "get g(): number", after: "get g(): string" }],
      },
    ])
  })
})
