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
const inF = (...body: string[]) => lines("export function f(api: Api, rest) {", ...body, "}")
const inClass = (field: string, ...body: string[]) =>
  lines("export class S {", `  ${field}`, "  run() {", ...body, "  }", "}")

describe("a called name or field says what it holds", () => {
  it.each([
    ["a parameter", inF("  api({ url })"), "api", "f"],
    ["a parameter behind a non-null assertion", inF("  api!({ url })"), "api!", "f"],
    [
      "a const of the module",
      lines("const api: Api = make()", "function f() { api() }"),
      "api",
      "f",
    ],
    ["a field", inClass("private api: Api", "    this.api({ url })"), "this.api", "S.run"],
    [
      "a parameter property that may be absent",
      inClass("constructor(private api?: Api | null) {}", "    this.api({ url })"),
      "this.api",
      "S.run",
    ],
  ])("by the type %s is declared with", async (_label, source, target, symbol) => {
    const call = await callOf(source, target, symbol)
    expect([call.calleeType, call.calleeCall]).toEqual(["Api", undefined])
  })

  it.each([
    ["a const", inF("  const send = http.create()", "  send()"), "send", 2],
    ["the callee itself", inF("  http.create()()"), "http.create", 2],
    ["a field", inClass("send = http.create()", "    this.send()"), "this.send", 2, "S.run"],
  ])("by the call %s is the result of", async (_label, source, target, line, symbol = "f") => {
    const { calls } = await walkOf(source, `ts:src/a.ts#${symbol}`)
    const held = calls.filter((call) => call.calleeCall !== undefined)
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ target, calleeCall: { target: "http.create", line } })
    expect(held[0]?.calleeType).toBeUndefined()
  })

  it.each([
    ["a const", inF("  const send = await http.create()", "  send()"), "send"],
    ["the callee itself", inF("  (await http.create())()"), "<computed>"],
  ])("by the call whose awaited result %s is", async (_label, source, target) => {
    const call = await callOf(source, target, "f")
    expect(call.calleeAwaitedCall).toMatchObject({ target: "http.create", line: 2 })
    expect(call).not.toHaveProperty("calleeCall")
  })

  it.each([
    ["a method of a name", inF("  api.get()"), "api.get", "f"],
    ["a method the class declares", inClass("get() {}", "    this.get()"), "this.get", "S.run"],
    ["a name with no type", inF("  rest()"), "rest", "f"],
    ["a let a call initializes", inF("  let send = make()", "  send()"), "send", "f"],
    [
      "a field the class gives another value",
      inClass("send = make()", "    this.send = other", "    this.send()"),
      "this.send",
      "S.run",
    ],
    [
      "a type a parameter of the class shadows",
      "export class S<Api> { constructor(private api: Api) {} run() { this.api() } }",
      "this.api",
      "S.run",
    ],
  ])("by nothing for %s", async (_label, source, target, symbol) => {
    const call = await callOf(source, target, symbol)
    expect(call).not.toHaveProperty("calleeType")
    expect(call).not.toHaveProperty("calleeCall")
  })
})

describe("a call is awaited", () => {
  it.each([
    ["in place", "await rest(1)", true],
    [
      "as an element of what an awaited `Promise.all` is handed",
      "await Promise.all([rest(1)])",
      true,
    ],
    [
      "as a template among them",
      "const [a] = await Promise.allSettled([other(), rest`a` as Rows])",
      true,
    ],
    ["and not in an array nothing awaits", "return Promise.all([rest(1)])", false],
    ["nor in one another function is handed", "await run([rest(1)])", false],
    ["nor deeper in an element", "await Promise.all([other(rest(1))])", false],
  ])("%s", async (_label, body, awaited) => {
    expect((await callOf(inF(`  ${body}`), "rest", "f")).inAwait).toBe(awaited)
  })
})

describe("an argument a `new` constructs names its class", () => {
  it.each<[string, string, (string | null)[]]>([
    ["alone", "rest(new OrderCreated(id))", ["OrderCreated"]],
    [
      "read off a namespace, without arguments",
      "rest(1, new events.OrderCreated)",
      [null, "events.OrderCreated"],
    ],
    ["through what keeps the value", "rest((new Order<Id>(id)) as Event)", ["Order"]],
  ])("%s", async (_label, body, classes) => {
    const call = await callOf(inF(`  ${body}`), "rest", "f")
    expect(call.constructedArgs).toEqual(classes)
  })

  it.each([
    ["a call's result", "rest(orderCreated(id))"],
    ["a list of them", "rest([new OrderCreated(id)])"],
    ["a class an expression gives", "rest(new (pick())(id))"],
  ])("and none for %s", async (_label, body) => {
    const call = await callOf(inF(`  ${body}`), "rest", "f")
    expect(call).not.toHaveProperty("constructedArgs")
  })
})

describe("an argument that is a construction carries what the class is handed", () => {
  const PUT = {
    target: "sdk.Put",
    argumentCount: 1,
    literalArgs: [null],
    objectArgs: [{ Bucket: "a", Key: null }],
    outlineArgs: [{ members: { Bucket: null, Key: null } }],
  }

  it.each([
    ["written in place", ['  s3.send(new sdk.Put({ Bucket: "a", Key: id }), 1)'], [PUT, null]],
    [
      "held by a const",
      ['  const put = new sdk.Put({ Bucket: "a", Key: id })', "  s3.send(put)"],
      [PUT],
    ],
    [
      "handed nothing",
      ["  s3.send(new sdk.List())"],
      [{ target: "sdk.List", argumentCount: 0, literalArgs: [] }],
    ],
  ])("%s", async (_label, body, constructions) => {
    const call = await callOf(inF(...body), "s3.send", "f")
    expect(call.constructionArgs).toEqual(constructions)
  })

  it.each([
    ["a let, which can hold another", ["  let put = new sdk.Put()", "  s3.send(put)"]],
    ["a parameter", ["  s3.send(rest)"]],
    ["what a call makes", ["  s3.send(sdk.put({}))"]],
  ])("and none for %s", async (_label, body) => {
    const call = await callOf(inF(...body), "s3.send", "f")
    expect(call).not.toHaveProperty("constructionArgs")
  })
})
