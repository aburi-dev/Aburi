import { guardedBody, recordingLogger, sig } from "@aburi/test-support"
import type { Symbol as IRSymbol, Summary } from "@aburi/types"
import { describe, expect, it } from "vitest"
import type { DiffInput } from "../src"
import {
  bare,
  diffSymbols,
  dropped,
  failCaller,
  fn,
  method,
  type Revision,
  UNSETTLED_OWNERS,
} from "./helpers"

function tracedBy(
  base: readonly IRSymbol[],
  head: readonly IRSymbol[],
  extras: Partial<DiffInput> = {},
) {
  const logger = recordingLogger()
  const diff = diffSymbols(base, head, { ...extras, logger })
  expect(diff).toEqual(diffSymbols(base, head, extras))
  return { diff, lines: logger.debugs.map((line) => line.message) }
}

const notCompared = (id: string, why: string) =>
  `diff/stage4: ts:${id} is not compared by name: ${why}`
const notPaired = (baseId: string, headId: string) =>
  `diff/stage4: ts:${baseId} and ts:${headId} are not paired: their owners do not correspond`
const notThroughMembers = (baseId: string, headId: string, why: string) =>
  `diff/stage4: ts:${baseId} and ts:${headId} are not paired through their members: ${why}`
const SAYS_TOO_LITTLE = "its name says too little to pair on"
const NO_SIGNATURE = "it has no signature, and a name alone does not pair"

describe("stage 4 says why it left a Symbol out", () => {
  it.each([
    [
      "a name that says too little",
      fn("src/a.ts", "render", "a"),
      fn("src/b.ts", "render", "b"),
      [
        notCompared("src/a.ts#render", SAYS_TOO_LITTLE),
        notCompared("src/b.ts#render", SAYS_TOO_LITTLE),
      ],
    ],
    [
      "no signature",
      fn("src/a.ts", "buildConfig", "a", {
        kind: "const",
        signature: null,
        rules: guardedBody("!a"),
      }),
      fn("src/b.ts", "buildConfig", "b", {
        kind: "const",
        signature: null,
        rules: guardedBody("!b"),
      }),
      [
        notCompared("src/a.ts#buildConfig", NO_SIGNATURE),
        notCompared("src/b.ts#buildConfig", NO_SIGNATURE),
      ],
    ],
    [
      "a name that says too little and no signature",
      fn("src/a.ts", "render", "a", { signature: null }),
      fn("src/b.ts", "render", "b", { signature: null }),
      [
        notCompared("src/a.ts#render", SAYS_TOO_LITTLE),
        notCompared("src/b.ts#render", SAYS_TOO_LITTLE),
      ],
    ],
  ])("for %s, on both sides", (_label, base, head, lines) => {
    const traced = tracedBy([base], [head])

    expect(traced.diff.summary).toMatchObject({ added: 1, removed: 1 })
    expect(traced.lines).toEqual(lines)
  })

  it.each([
    ["reaching the whole bucket", []],
    [
      "walking the token index",
      [method("src/a.ts", "Other.listOrders", "c"), method("src/a.ts", "Other.saveInvoice", "d")],
    ],
  ])("names the pairing the owner gate refused, the head %s", (_label, others) => {
    const traced = tracedBy(
      [method("src/a.ts", "UserRepo.findUser", "a"), ...others],
      [method("src/b.ts", "UsersRepository.findUser", "b")],
    )

    expect(traced.diff.summary).toMatchObject({ added: 1, removed: 1 + others.length })
    expect(traced.lines).toEqual([
      notPaired("src/a.ts#UserRepo.findUser", "src/b.ts#UsersRepository.findUser"),
    ])
  })

  it.each<[string, IRSymbol, string[]]>([
    [
      "scores a refused pairing of one name, whose first parameter was added",
      fn("src/b.ts", "getUser", "b", {
        signature: sig({ inputs: [{ name: "id", type: "string" }] }),
        rules: guardedBody("!b"),
      }),
      [
        "diff/stage4: ts:src/a.ts#getUser and ts:src/b.ts#getUser are not paired: they scored 0.9, under 0.95",
      ],
    ],
    [
      "says nothing of two names that scored below their row",
      fn("src/b.ts", "getUsers", "b", { signature: sig(), rules: guardedBody("!b") }),
      [],
    ],
  ])("%s", (_label, head, lines) => {
    const base = fn("src/a.ts", "getUser", "a", { signature: sig(), rules: guardedBody("!a") })
    const traced = tracedBy([base], [head])

    expect(traced.diff.summary).toMatchObject({ added: 1, removed: 1 })
    expect(traced.lines).toEqual(lines)
  })

  it("names a refused pairing that shares no member token, under a threshold low enough to reach it", () => {
    const traced = tracedBy(
      [
        method("src/a.ts", "UserRepo.findUser", "a"),
        method("src/a.ts", "Other.listOrders", "c", {
          signature: sig({ inputs: [{ name: "id", type: "number" }], outputs: ["User"] }),
        }),
      ],
      [method("src/b.ts", "InvoiceClient.sendReminder", "b")],
      { nameSignatureThreshold: 0.5 },
    )

    expect(traced.diff.summary).toMatchObject({ added: 1, removed: 2 })
    expect(traced.lines).toEqual([
      notPaired("src/a.ts#UserRepo.findUser", "src/b.ts#InvoiceClient.sendReminder"),
    ])
  })
})

describe("stage 4 says why an owner's members did not pair it", () => {
  const NAMES = "their names do not correspond"
  const SHARED = "the head also holds members paired from elsewhere"
  const split = (baseId: string) =>
    `diff/stage4: ts:${baseId} is not paired through its members: they did not all pair into one owner`

  it.each<[string, Revision, string[]]>([
    [
      "its methods paired into two classes",
      UNSETTLED_OWNERS.split,
      [
        notCompared("src/old.ts#Invoice", SAYS_TOO_LITTLE),
        notCompared("src/new.ts#Invoice", SAYS_TOO_LITTLE),
        notCompared("src/new.ts#Printer", SAYS_TOO_LITTLE),
        split("src/old.ts#Invoice"),
      ],
    ],
    [
      "its function moved to the top level",
      UNSETTLED_OWNERS.hoisted,
      [
        notCompared("src/old.ts#Billing", SAYS_TOO_LITTLE),
        notCompared("src/new.ts#Billing", SAYS_TOO_LITTLE),
        split("src/old.ts#Billing"),
      ],
    ],
    [
      "the two names do not correspond",
      UNSETTLED_OWNERS.renamed,
      [
        notCompared("src/old.ts#Invoice", SAYS_TOO_LITTLE),
        notCompared("src/new.ts#Receipt", SAYS_TOO_LITTLE),
        notThroughMembers("src/old.ts#Invoice", "src/new.ts#Receipt", NAMES),
      ],
    ],
    [
      "the head sits a scope deeper",
      UNSETTLED_OWNERS.nested,
      [
        notCompared("src/old.ts#BillingInvoices", NO_SIGNATURE),
        notCompared("src/new.ts#Billing::Invoice", NO_SIGNATURE),
        notThroughMembers("src/old.ts#BillingInvoices", "src/new.ts#Billing::Invoice", NAMES),
      ],
    ],
    [
      "two classes merged into one",
      UNSETTLED_OWNERS.merged,
      [
        notCompared("src/a.ts#Invoice", SAYS_TOO_LITTLE),
        notCompared("src/b.ts#Invoice", SAYS_TOO_LITTLE),
        notCompared("src/c.ts#Invoice", SAYS_TOO_LITTLE),
        notThroughMembers("src/a.ts#Invoice", "src/c.ts#Invoice", SHARED),
        notThroughMembers("src/b.ts#Invoice", "src/c.ts#Invoice", SHARED),
      ],
    ],
    [
      "the head also took in a top-level function",
      UNSETTLED_OWNERS.joined,
      [
        notCompared("src/old.ts#Billing", SAYS_TOO_LITTLE),
        notCompared("src/new.ts#Billing", SAYS_TOO_LITTLE),
        notThroughMembers("src/old.ts#Billing", "src/new.ts#Billing", SHARED),
      ],
    ],
  ])("when %s", (_label, { base, head }, lines) => {
    expect(tracedBy(base, head).lines).toEqual(lines)
  })

  it("writes no line for an owner its members paired, which is no added or removed entry", () => {
    const traced = tracedBy(
      [bare("src/old.ts", "Invoice"), method("src/old.ts", "Invoice.render", "a")],
      [bare("src/new.ts", "Invoice"), method("src/new.ts", "Invoice.render", "a")],
    )

    expect(traced.diff.summary).toMatchObject({ moved: 2, added: 0, removed: 0 })
    expect(traced.lines).toEqual([])
  })
})

const CONTROLLERS = ["User", "Order", "Product", "Invoice", "Payment"]

describe("stage 4 traces nothing it decided on a score, or that a pairing settled", () => {
  it.each<[string, IRSymbol[], IRSymbol[], Partial<Summary>]>([
    [
      "a pairing it made",
      [method("src/a.ts", "UserRepo.findUser", "a")],
      [method("src/b.ts", "UserRepos.findUser", "b")],
      { movedChanged: 1, added: 0, removed: 0 },
    ],
    [
      "five classes moved together, each method pairing with its own",
      CONTROLLERS.map((owner, i) => method("src/a.ts", `${owner}Controller.findOne`, `a${i}`)),
      CONTROLLERS.map((owner, i) => method("src/b.ts", `${owner}Controller.findOne`, `b${i}`)),
      { movedChanged: 5, added: 0, removed: 0 },
    ],
    [
      "a base the gate would refuse whose head paired elsewhere",
      [method("src/a.ts", "UserRepo.findUser", "a"), method("src/a.ts", "AdminRepo.findUser", "c")],
      [method("src/b.ts", "UserRepo.findUser", "b")],
      { movedChanged: 1, added: 0, removed: 1 },
    ],
    [
      "a head the gate would refuse whose base paired elsewhere",
      [method("src/a.ts", "UserRepo.findUser", "a")],
      [method("src/b.ts", "UserRepo.findUser", "b"), method("src/b.ts", "AdminRepo.findUser", "c")],
      { movedChanged: 1, added: 1, removed: 0 },
    ],
    [
      "a pair the gate would refuse that scores below its row",
      [method("src/a.ts", "UserRepo.findUser", "a")],
      [
        method("src/b.ts", "AdminRepo.findUser", "b", {
          signature: sig({ inputs: [{ name: "id", type: "number" }], outputs: ["User"] }),
        }),
      ],
      { added: 1, removed: 1 },
    ],
    [
      "a name of one word its caller followed",
      [failCaller("src/main.ts", "m1", "ts:src/route.ts#fail"), fn("src/route.ts", "fail", "a")],
      [failCaller("src/main.ts", "m2", "ts:src/shared.ts#fail"), fn("src/shared.ts", "fail", "b")],
      { movedChanged: 1, added: 0, removed: 0 },
    ],
    [
      "a dropped Symbol, whose name says too little",
      [dropped("src/a.ts", "render")],
      [dropped("src/b.ts", "render")],
      {},
    ],
  ])("for %s", (_label, base, head, summary) => {
    const traced = tracedBy(base, head)

    expect(traced.diff.summary).toMatchObject(summary)
    expect(traced.lines).toEqual([])
  })
})
