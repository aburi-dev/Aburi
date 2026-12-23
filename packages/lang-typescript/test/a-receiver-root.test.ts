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
      "a readonly field",
      inClass("readonly api = createClient()", "    this.api.post.list.query()"),
      "this.api.post.list.query",
      "S.run",
      { target: "createClient", line: 2 },
    ],
  ])("by the call %s holds the result of", async (_label, source, target, symbol, held) => {
    const call = await callOf(source, target, symbol)
    expect([call.receiverRootCall, call.receiverRootType]).toEqual([held, undefined])
  })

  it.each([
    ["the receiver is the name itself", inF("  stripe.create()"), "stripe.create", "f"],
    [
      "the receiver is the field itself",
      inClass("private stripe: Stripe", "    this.stripe.create()"),
      "this.stripe.create",
      "S.run",
    ],
    ["a call stands between them", inF("  stripe.list().data.map()"), "stripe.list.data.map", "f"],
    ["nothing declares what the name holds", inF("  rest.a.b()"), "rest.a.b", "f"],
    [
      "a field can be assigned again",
      inClass("api = createClient()", "    this.api.post.list()"),
      "this.api.post.list",
      "S.run",
    ],
    [
      "a let can be assigned again",
      inF("  let api = createClient()", "  api.post.list()"),
      "api.post.list",
      "f",
    ],
  ])("by nothing where %s", async (_label, source, target, symbol) => {
    const call = await callOf(source, target, symbol)
    expect(call).not.toHaveProperty("receiverRootType")
    expect(call).not.toHaveProperty("receiverRootCall")
  })
})
