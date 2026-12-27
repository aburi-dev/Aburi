import type { CallCandidate } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { walkOf } from "./fixtures/ctx"

const callOf = async (source: string, target: string, symbol: string): Promise<CallCandidate> => {
  const [call, ...others] = (await walkOf(source, `ts:src/a.ts#${symbol}`)).calls.filter(
    (c) => c.target === target,
  )
  if (call === undefined || others.length > 0) throw new Error(`no one call of ${target}`)
  return call
}

const lines = (...written: string[]) => written.join("\n")
const inF = (...body: string[]) => lines("export function f(stripe: Stripe, rest) {", ...body, "}")
const inClass = (field: string, ...body: string[]) =>
  lines("export class S {", `  ${field}`, "  run() {", ...body, "  }", "}")

describe("a call on a member names what the member is read off", () => {
  it.each([
    ["a parameter's type", inF("  stripe.customers.create()"), "stripe.customers.create", "f"],
    [
      "the class a const is constructed from",
      lines(
        "const stripe = new Stripe(key)",
        inF("  stripe.a.b.create()").replace("stripe: ", "s: "),
      ),
      "stripe.a.b.create",
      "f",
    ],
    [
      "a type behind a subscript and a non-null assertion",
      inF("  stripe!.customers[region]!.create()"),
      "stripe!.customers.<computed>.create",
      "f",
    ],
    [
      "a field's type",
      inClass("private stripe: Stripe", "    this.stripe.customers.create()"),
      "this.stripe.customers.create",
      "S.run",
    ],
    [
      "a parameter property's type",
      inClass("constructor(private stripe: Stripe) {}", "    this.stripe.customers.create()"),
      "this.stripe.customers.create",
      "S.run",
    ],
  ])("by %s", async (_label, source, target, symbol) => {
    const call = await callOf(source, target, symbol)
    expect([call.receiverRootType, call.receiverType, call.receiverRootCall]).toEqual([
      "Stripe",
      undefined,
      undefined,
    ])
  })

  it.each([
    [
      "a const",
      lines("export function C() {", "  const trpc = useTRPC()", "  trpc.post.byId.query()", "}"),
      "trpc.post.byId.query",
      "C",
      { target: "useTRPC", line: 2 },
    ],
    [
      "a const the call sits in a callback under",
      lines(
        "export function C() {",
        "  const trpc = hooks.useTRPC()",
        "  rows.map(() => trpc.post.byId.query())",
        "}",
      ),
      "trpc.post.byId.query",
      "C",
      { target: "hooks.useTRPC", line: 2 },
    ],
    [
      "a let",
      lines("export function C() {", "  let api = createClient()", "  api.a.b()", "}"),
      "api.a.b",
      "C",
      { target: "createClient", line: 2 },
    ],
    [
      "a const an export is assigned on the way to",
      lines("const api = exports.api = createClient()", "function f() {", "  api.a.b()", "}"),
      "api.a.b",
      "f",
      { target: "createClient", line: 1 },
    ],
    [
      "a field",
      inClass("private api = createClient()", "    this.api.post.list.query()"),
      "this.api.post.list.query",
      "S.run",
      { target: "createClient", line: 2 },
    ],
    [
      "a member of a call written in place",
      inF("  make(1).a.b()"),
      "make.a.b",
      "f",
      { target: "make", line: 2, args: { literalArgs: ["1"] } },
    ],
    [
      "a member of what a method gives",
      inF("  stripe.list().data.map()"),
      "stripe.list.data.map",
      "f",
      { target: "stripe.list", line: 2, receiverType: "Stripe" },
    ],
  ])("by the call that gives %s", async (_label, source, target, symbol, held) => {
    const call = await callOf(source, target, symbol)
    expect(call.receiverRootCall).toMatchObject(held)
    expect(call.receiverRootType).toBeUndefined()
  })

  it.each([
    ["a const", inF("  const api = await open()", "  api.a.b()"), "api.a.b"],
    ["a member of it, written in place", inF("  (await open()).a.b()"), "<computed>.a.b"],
    [
      "a member of it, asserted",
      inF("  ;(await (open() as Promise<Api>))!.a.b()"),
      "<computed>.a.b",
    ],
  ])("by the call whose awaited result is %s", async (_label, source, target) => {
    const call = await callOf(source, target, "f")
    expect(call.receiverRootAwaitedCall).toMatchObject({ target: "open", line: 2 })
    expect(call).not.toHaveProperty("receiverRootCall")
  })

  it("by the class of a construction written in place", async () => {
    const call = await callOf(inF("  new Resend(key).emails.send()"), "<computed>.emails.send", "f")
    expect(call.receiverRootType).toBe("Resend")
  })

  it("for the call that gives a receiver as well", async () => {
    const source = inClass(
      "constructor(private stripe: Stripe) {}",
      "    const page = this.stripe.customers.list()",
      "    page.next()",
    )
    expect((await callOf(source, "page.next", "S.run")).receiverCall).toMatchObject({
      target: "this.stripe.customers.list",
      receiverRootType: "Stripe",
    })
  })

  it.each([
    ["the receiver is the name itself", inF("  stripe.create()"), "stripe.create", "f"],
    [
      "the receiver is the field itself",
      inClass("private stripe: Stripe", "    this.stripe.create()"),
      "this.stripe.create",
      "S.run",
    ],
    ["nothing declares what the name holds", inF("  rest.a.b()"), "rest.a.b", "f"],
    [
      "an annotation says a type with no name",
      inClass("api: { post: Post } = createClient()", "    this.api.post.list()"),
      "this.api.post.list",
      "S.run",
    ],
    [
      "a pattern takes the name out of the call's result",
      inF("  const { api } = createClient()", "  api.post.list()"),
      "api.post.list",
      "f",
    ],
    [
      "a value is only assigned later",
      inF("  let api", "  api = createClient()", "  api.post.list()"),
      "api.post.list",
      "f",
    ],
    [
      "a let waits for a call",
      inF("  let api = await createClient()", "  api.post.list()"),
      "api.post.list",
      "f",
    ],
  ])("by nothing where %s", async (_label, source, target, symbol) => {
    const call = await callOf(source, target, symbol)
    expect(call).not.toHaveProperty("receiverRootType")
    expect(call).not.toHaveProperty("receiverRootCall")
    expect(call).not.toHaveProperty("receiverRootAwaitedCall")
  })
})

describe("a call through a parameter says which one", () => {
  it.each([
    ["the parameter itself", "function f(event) { event.fetch() }", "event.fetch", { index: 0 }],
    ["a later one", "function f(a, event = {}) { event.fetch() }", "event.fetch", { index: 1 }],
    [
      "one written after `this`",
      "function f(this: Ctx, event) { event.fetch() }",
      "event.fetch",
      { index: 0 },
    ],
    [
      "an arrow's without parentheses",
      "const f = event => event.fetch()",
      "event.fetch",
      { index: 0 },
    ],
    [
      "a property a pattern reads",
      "const f = async ({ id, fetch }) => { await fetch(id) }",
      "fetch",
      { index: 0, key: "fetch" },
    ],
    [
      "a property under another name, with a default",
      'function f({ "fetch": send = other }: Event) { send() }',
      "send",
      { index: 0, key: "fetch" },
    ],
    [
      "a property a const of the body reads",
      "function f(event) { const { fetch } = event; fetch() }",
      "fetch",
      { index: 0, key: "fetch" },
    ],
    [
      "one a callback inside the function calls",
      "function f({ fetch }) { ids.map((id) => fetch(id)) }",
      "fetch",
      { index: 0, key: "fetch" },
    ],
  ])("for %s", async (_label, source, target, read) => {
    const call = await callOf(`export ${source}`, target, "f")
    expect(call.headParameter).toEqual(read)
  })

  it.each([
    ["a nested function's parameter", "function f() { ids.map((id) => id.run()) }", "id.run"],
    ["a property of a property", "function f({ event: { fetch } }) { fetch() }", "fetch"],
    ["what a pattern leaves over", "function f({ id, ...event }) { event.fetch() }", "event.fetch"],
    ["an element of an array", "function f([fetch]) { fetch() }", "fetch"],
    ["a computed key", "function f({ [key]: fetch }) { fetch() }", "fetch"],
    ["a local", "function f(event) { const fetch = event.fetch; fetch() }", "fetch"],
    [
      "a property a let of the body reads",
      "function f(event) { let { fetch } = event; fetch() }",
      "fetch",
    ],
    ["a global", "function f(event) { fetch() }", "fetch"],
    ["a function expression's own name", "const f = function g() { g.run() }", "g.run"],
  ])("and none for %s", async (_label, source, target) => {
    const call = await callOf(`export ${source}`, target, "f")
    expect(call).not.toHaveProperty("headParameter")
  })
})

describe("a call through what another call made says what that call was handed", () => {
  const args = {
    argumentCount: 2,
    literalArgs: ["/api", null],
    objectArgs: [null, { mode: "cors" }],
  }

  it.each([
    ["the client the receiver is a member of", "client.users.list", "receiverRootCall"],
    ["the receiver", "client.list", "receiverCall"],
    ["the callee", "client", "calleeCall"],
  ] as const)("for %s", async (_label, target, field) => {
    const source = lines(
      'const client = make<App>("/api", { mode: "cors" })',
      inF(`  ${target}()`).replace("stripe: Stripe, ", ""),
    )
    expect((await callOf(source, target, "f"))[field]).toEqual({ target: "make", line: 1, args })
  })

  it("names each argument of the call that made a value that is a name or a member path", async () => {
    const source =
      'const run = make(exec, cp["exec"]!, load(), "exec", this.exec)\nfunction f() { run("ls") }'
    const made = (await callOf(source, "run", "f")).calleeCall?.args
    expect(made?.pathArgs).toEqual(["exec", "cp.exec", null, null, null])
  })

  it("names no path off a name a scope nearer than the module binds", async () => {
    const source = "function f(exec) { const run = make(exec, exec.sync, setTimeout); run() }"
    const made = (await callOf(source, "run", "f")).calleeCall?.args
    expect(made?.pathArgs).toEqual([null, null, "setTimeout"])
  })

  it("names the module's export each argument written as a require of it is", async () => {
    const source =
      'const run = make(require("cp").exec, require("a")["b"].c, require("d"), require(e).f, require("g").h())\nfunction f() { run("ls") }'
    const made = (await callOf(source, "run", "f")).calleeCall?.args
    expect(made?.requiredArgs).toEqual([
      { source: "cp", imported: "*", written: "require.exec" },
      { source: "a", imported: "*", written: "require.b.c" },
      { source: "d", imported: "*", written: "require" },
      null,
      null,
    ])
  })
})
