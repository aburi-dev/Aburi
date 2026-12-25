import { call, effect, makeIR, soleChange } from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { diffOf, fn, guarded } from "./helpers"

const NOTHING = { added: [], removed: [], modified: [] }

const callee = fn("src/errors.ts", "reasonOf", "reasonOf")
const calleeMoved = fn("src/reason.ts", "reasonOf", "reasonOf")
const other = fn("src/other.ts", "reasonOf", "other")

function callerOf(target: IRSymbol | null, line: number, seed: string): IRSymbol {
  const resolved = target === null ? null : target.id
  return fn("src/report.ts", "report", seed, {
    calls: [call({ target: "reasonOf", line, resolved })],
    effects:
      target === null
        ? []
        : [
            effect({
              id: "log.write",
              target: "console.error",
              plugin: "effects-console",
              propagated: true,
              derivedFrom: [target.id],
            }),
          ],
  })
}

/** What changed in the caller when `callee` moved file, and the caller was edited beside it. */
function callerDelta(base: IRSymbol, head: IRSymbol, headSymbols: readonly IRSymbol[]) {
  const { symbols } = diffOf(
    makeIR({ symbols: [callee, base] }),
    makeIR({ symbols: [head, ...headSymbols] }),
    { gitRenames: new Map([["src/errors.ts", "src/reason.ts"]]) },
  )
  return soleChange(
    symbols.filter((change) => change.status === "changed"),
    "changed",
  ).delta
}

describe("a caller of a function the diff paired under another id", () => {
  it.each([
    ["beside its line", 4],
    ["beyond the line window", 40],
  ])("reports neither the call nor what it propagates, %s", (_, line) => {
    const delta = callerDelta(callerOf(callee, 4, "v1"), callerOf(calleeMoved, line, "v2"), [
      calleeMoved,
    ])

    expect(delta.calls).toEqual(NOTHING)
    expect(delta.effects).toEqual(NOTHING)
  })

  it("does not report a call to itself when it is the one that moved", () => {
    const recursive = (file: string, seed: string) =>
      fn(file, "reasonOf", seed, {
        calls: [call({ target: "reasonOf", line: 4, resolved: `ts:${file}#reasonOf` })],
      })
    const { symbols } = diffOf(
      makeIR({ symbols: [recursive("src/errors.ts", "v1")] }),
      makeIR({ symbols: [recursive("src/reason.ts", "v2")] }),
      { gitRenames: new Map([["src/errors.ts", "src/reason.ts"]]) },
    )

    expect(soleChange(symbols, "moved+changed").delta.calls).toEqual(NOTHING)
  })

  describe("in place", () => {
    const totalled = guarded("src/price.ts", "computeTotalPrice", "body", "function")
    const renamed = guarded("src/price.ts", "computeFinalPrice", "body", "function")
    const calling = (callee: IRSymbol, target: string, line: number, seed: string) =>
      fn("src/report.ts", "report", seed, {
        calls: [call({ target, line, resolved: callee.id })],
      })
    const callsOf = (base: readonly IRSymbol[], head: readonly IRSymbol[]) => {
      const { symbols } = diffOf(makeIR({ symbols: [...base] }), makeIR({ symbols: [...head] }))
      return soleChange(
        symbols.filter((change) => change.status === "changed"),
        "changed",
      ).delta.calls
    }

    it.each([
      ["under its new name", "computeFinalPrice", 4],
      ["under its new name, beyond the line window", "computeFinalPrice", 40],
      ["as it was, through an alias", "computeTotalPrice", 4],
    ])("does not report a call to a renamed function written %s", (_, target, line) => {
      const calls = callsOf(
        [totalled, calling(totalled, "computeTotalPrice", 4, "v1")],
        [renamed, calling(renamed, target, line, "v2")],
      )

      expect(calls).toEqual(NOTHING)
    })

    it("reports a call to one function written another way", () => {
      const before = calling(totalled, "price.computeTotalPrice", 4, "v1")
      const after = calling(totalled, "computeTotalPrice", 4, "v2")

      expect(callsOf([totalled, before], [totalled, after])).toEqual({
        ...NOTHING,
        added: after.calls,
        removed: before.calls,
      })
    })
  })

  it.each<[string, IRSymbol | null]>([
    ["resolves to another function", other],
    ["no longer resolves", null],
  ])("still reports a call that %s", (_, target) => {
    const before = callerOf(callee, 4, "v1")
    const after = callerOf(target, 4, "v2")
    const { calls } = callerDelta(before, after, [calleeMoved, other])

    expect(calls).toEqual({ ...NOTHING, modified: after.calls, modifiedFrom: before.calls })
  })
})
