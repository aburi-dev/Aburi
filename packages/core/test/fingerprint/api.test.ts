import { decorator, effect, rule, sig } from "@aburi/test-support"
import type { Symbol as IRSymbol, Signature } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { makeLanguageId } from "../../src/id"
import { apiFingerprint } from "../../src/index"
import { makeSymbol, type SymbolOverrides } from "../fixtures/ir"

const SIGNATURE = sig({
  inputs: [{ name: "dto", type: "CreateInvoiceDto" }],
  outputs: ["Promise<Invoice>"],
  throws: ["CreditLimitExceeded"],
  async: true,
})

const POST = decorator({
  name: "Post",
  raw: "Post('/invoices')",
  arguments: ["'/invoices'"],
  boundary: true,
  line: 12,
})
const GUARDS = decorator({
  name: "UseGuards",
  raw: "UseGuards(RolesGuard)",
  arguments: ["RolesGuard"],
  line: 13,
})
const OK = decorator({ name: "ApiResponse", raw: "ApiResponse(200)", line: 10 })
const NOT_FOUND = decorator({ name: "ApiResponse", raw: "ApiResponse(404)", line: 11 })

function method(overrides: SymbolOverrides = {}): IRSymbol {
  return makeSymbol("ts:src/a.ts#InvoiceService.createInvoice", {
    kind: "method",
    signature: SIGNATURE,
    ...overrides,
  })
}

function withSignature(overrides: Partial<Signature>): IRSymbol {
  return method({ signature: { ...SIGNATURE, ...overrides } })
}

function exported(name: string, derivedBy: string[]): IRSymbol {
  return makeSymbol(`ts:src/route.ts#${name}`, { kind: "const", derivedBy })
}

const overloaded = (...overloads: Partial<Signature>[]) =>
  withSignature({ overloads: overloads.map(sig) })

const taking = (type: string, name = "x"): Partial<Signature> => ({ inputs: [{ name, type }] })

/** `type` everywhere a signature writes one, reading as `positional` without its names. */
const callback = (type: string, positional: string): Partial<Signature> => ({
  inputs: [{ name: "cb", type }],
  outputs: [type],
  typeParameters: [type],
  positionalTypes: [{ type, positional }],
})

describe("apiFingerprint", () => {
  it("is what an IR written before overloads were recorded holds, for a Symbol without them", () => {
    expect(apiFingerprint(method())).toBe("025723dcd4e4")
  })
})

describe("apiFingerprint ignores", () => {
  it.each<[string, IRSymbol, IRSymbol]>([
    [
      "an overload's parameter name",
      overloaded(taking("string", "id")),
      overloaded(taking("string", "key")),
    ],
    ["an empty overload list", overloaded(), method()],
    [
      "a name in a type the signature reads without it",
      withSignature(callback("(x: A) => B", "(#1.0: A) => B")),
      withSignature(callback("(y: A) => B", "(#1.0: A) => B")),
    ],
    [
      "such a name in an overload",
      overloaded(callback("(x: A) => B", "(#1.0: A) => B")),
      overloaded(callback("(y: A) => B", "(#1.0: A) => B")),
    ],
    [
      "a parameter's name",
      withSignature({ inputs: [{ name: "input", type: "CreateInvoiceDto" }] }),
      method(),
    ],
    [
      "a `...` spelled into a parameter's name",
      withSignature({ inputs: [{ name: "...ids", type: "string[]" }] }),
      withSignature({ inputs: [{ name: "ids", type: "string[]" }] }),
    ],
    [
      "a reflowed type",
      withSignature({ outputs: ["Map<string,\n    Invoice>"] }),
      withSignature({ outputs: ["Map<string, Invoice>"] }),
    ],
    [
      "the order of the throws list",
      withSignature({ throws: ["A", "B"] }),
      withSignature({ throws: ["B", "A"] }),
    ],
    [
      "rules, effects and calls",
      method({
        rules: [rule({ type: "guard", line: 5, condition: "x > 0" })],
        effects: [
          effect({ id: "db.write", target: "prisma.invoice.create", plugin: "p", line: 7 }),
        ],
        calls: [{ target: "helper", line: 8, resolved: null }],
      }),
      method(),
    ],
    [
      "the order decorators are declared in",
      method({ decorators: [POST, GUARDS] }),
      method({ decorators: [GUARDS, POST] }),
    ],
    [
      "the order of same-name decorators, which are kept in line order",
      method({ decorators: [OK, NOT_FOUND] }),
      method({ decorators: [NOT_FOUND, OK] }),
    ],
    [
      "the order of a parameter's decorators",
      withSignature({
        inputs: [{ name: "repo", type: "Repo", decorators: ["Optional()", "Inject(REPO)"] }],
      }),
      withSignature({
        inputs: [{ name: "repo", type: "Repo", decorators: ["Inject(REPO)", "Optional()"] }],
      }),
    ],
    [
      "the class the member sits in",
      method({ name: "Old.createInvoice" }),
      method({ name: "New.createInvoice" }),
    ],
    ["the language", method({ language: makeLanguageId("tsx") }), method()],
    [
      "which spelling exports a declaration under its own name",
      exported("handler", ["export-clause:handler"]),
      exported("handler", ["export-keyword"]),
    ],
    [
      "the order of the names a declaration is exported under",
      exported("handler", ["export-clause:GET", "export-clause:POST"]),
      exported("handler", ["export-clause:POST", "export-clause:GET"]),
    ],
    [
      "rationale tokens that export nothing",
      exported("handler", ["variable-assigned-function", "export-keyword"]),
      exported("handler", ["export-keyword"]),
    ],
  ])("%s", (_what, a, b) => {
    expect(apiFingerprint(a)).toBe(apiFingerprint(b))
  })
})

describe("apiFingerprint moves with", () => {
  it.each<[string, IRSymbol, IRSymbol]>([
    ["an overload added", overloaded(taking("string")), method()],
    ["an overload retyped", overloaded(taking("string")), overloaded(taking("number"))],
    [
      "an overload's return type",
      overloaded({ outputs: ["string"] }),
      overloaded({ outputs: ["number"] }),
    ],
    [
      "the order of the overloads, whose first match a call takes",
      overloaded(taking("string"), taking("number")),
      overloaded(taking("number"), taking("string")),
    ],
    [
      "a type that reads otherwise without its names",
      withSignature(callback("(x: A) => B", "(#1.0: A) => B")),
      withSignature(callback("(x: A) => C", "(#1.0: A) => C")),
    ],
    ["visibility", method({ visibility: "private" }), method()],
    ["kind", method({ kind: "function" }), method()],
    ["extKind", method({ extKind: "framework:nestjs:controller" }), method()],
    ["the member's own name", method({ name: "InvoiceService.updateInvoice" }), method()],
    ["an added output", withSignature({ outputs: ["Promise<Invoice>", "Metadata"] }), method()],
    [
      "an added throws entry",
      withSignature({ throws: ["CreditLimitExceeded", "AuditFailed"] }),
      method(),
    ],
    ["async", withSignature({ async: false }), method()],
    ["generator", withSignature({ generator: true }), method()],
    ["a receiver", withSignature({ receiver: "&self" }), method()],
    [
      "how the receiver is taken",
      withSignature({ receiver: "&mut self" }),
      withSignature({ receiver: "&self" }),
    ],
    ["an added type parameter", withSignature({ typeParameters: ["T"] }), method()],
    [
      "a type parameter's constraint",
      withSignature({ typeParameters: ["T extends string"] }),
      withSignature({ typeParameters: ["T extends number"] }),
    ],
    [
      "a parameter becoming optional",
      withSignature({ inputs: [{ name: "dto", type: "CreateInvoiceDto", optional: true }] }),
      method(),
    ],
    [
      "a parameter becoming rest",
      withSignature({ inputs: [{ name: "dto", type: "CreateInvoiceDto", rest: true }] }),
      method(),
    ],
    [
      "optional against rest, which are two contracts",
      withSignature({ inputs: [{ name: "dto", type: "CreateInvoiceDto", optional: true }] }),
      withSignature({ inputs: [{ name: "dto", type: "CreateInvoiceDto", rest: true }] }),
    ],
    [
      "a parameter property's accessibility",
      withSignature({
        inputs: [{ name: "dto", type: "CreateInvoiceDto", modifiers: ["private"] }],
      }),
      withSignature({ inputs: [{ name: "dto", type: "CreateInvoiceDto", modifiers: ["public"] }] }),
    ],
    [
      "a parameter becoming a parameter property",
      withSignature({
        inputs: [{ name: "dto", type: "CreateInvoiceDto", modifiers: ["readonly"] }],
      }),
      method(),
    ],
    [
      "a parameter decorator's argument",
      withSignature({ inputs: [{ name: "id", type: "string", decorators: ['Param("id")'] }] }),
      withSignature({ inputs: [{ name: "id", type: "string", decorators: ['Param("userId")'] }] }),
    ],
    [
      "an added parameter decorator",
      withSignature({
        inputs: [{ name: "dto", type: "CreateInvoiceDto", decorators: ["Body()"] }],
      }),
      method(),
    ],
    [
      "the order of parameters",
      withSignature({
        inputs: [
          { name: "a", type: "A" },
          { name: "b", type: "B" },
        ],
      }),
      withSignature({
        inputs: [
          { name: "b", type: "B" },
          { name: "a", type: "A" },
        ],
      }),
    ],
    [
      "the order of outputs",
      withSignature({ outputs: ["A", "B"] }),
      withSignature({ outputs: ["B", "A"] }),
    ],
    ["an added decorator", method({ decorators: [POST] }), method()],
    [
      "a decorator's argument",
      method({ decorators: [POST] }),
      method({
        decorators: [{ ...POST, raw: "Post('/customers')", arguments: ["'/customers'"] }],
      }),
    ],
    [
      "a decorator's boundary flag",
      method({ decorators: [POST] }),
      method({ decorators: [{ ...POST, boundary: false }] }),
    ],
    [
      "swapping the lines of two same-name decorators",
      method({ decorators: [OK, NOT_FOUND] }),
      method({
        decorators: [
          { ...NOT_FOUND, line: 10 },
          { ...OK, line: 11 },
        ],
      }),
    ],
    [
      "an added export name",
      exported("handler", ["export-clause:GET", "export-clause:DELETE"]),
      exported("handler", ["export-clause:GET"]),
    ],
    [
      "a renamed export",
      exported("handler", ["export-clause:DELETE"]),
      exported("handler", ["export-clause:GET"]),
    ],
    [
      "a renamed export of a declaration also exported under its own name",
      exported("connect", ["export-keyword", "export-clause:start"]),
      exported("connect", ["export-keyword", "export-clause:open"]),
    ],
    [
      "dropping the export under a declaration's own name beside an alias",
      exported("connect", ["export-keyword", "export-clause:open"]),
      exported("connect", ["export-clause:open"]),
    ],
    [
      "a named declaration becoming the default export",
      exported("Page", ["export-default"]),
      exported("Page", ["export-keyword"]),
    ],
    [
      "a default export becoming the module's export assignment",
      exported("<default>", ["export-assignment"]),
      exported("<default>", ["export-default"]),
    ],
  ])("%s", (_what, a, b) => {
    expect(apiFingerprint(a)).not.toBe(apiFingerprint(b))
  })
})
