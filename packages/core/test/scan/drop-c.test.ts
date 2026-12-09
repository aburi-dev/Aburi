import { makeCall } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { buildDropCFilter, type DropCFilterInput } from "../../src"

const decomposed = "café".normalize("NFD")
const composed = decomposed.normalize("NFC")

interface Reading {
  readonly keeps: boolean
  readonly prefixDrops: boolean
}

function read(input: DropCFilterInput, target: string): Reading {
  const filter = buildDropCFilter(input)
  const call = makeCall({ target })
  return { keeps: filter.keeps(call), prefixDrops: filter.prefixDrops(call) }
}

const DROPPED: Reading = { keeps: false, prefixDrops: true }
const UNNAMED: Reading = { keeps: false, prefixDrops: false }
const KEPT: Reading = { keeps: true, prefixDrops: true }

describe("buildDropCFilter", () => {
  it.each([
    "console.log",
    "console.info",
    "console.warn",
    "console.error",
    "console.debug",
    "console.trace",
    "console.table",
    "console.dir",
    "console.group",
    "console.groupEnd",
    "process.stdout.write",
    "process.stderr.write",
  ])("drops the core callee %s with nothing configured", (target) => {
    expect(read({}, target)).toEqual(DROPPED)
  })

  it.each(["prisma.user.create", "this.service.method", "consoleWrap.method"])(
    "names %s nowhere with nothing configured",
    (target) => {
      expect(read({}, target)).toEqual(UNNAMED)
    },
  )

  it.each<[string, DropCFilterInput, string, Reading]>([
    [
      "a suppress prefix drops a member call",
      { suppress: ["myLogger", "metrics"] },
      "metrics.counter",
      DROPPED,
    ],
    ["a suppress prefix drops the bare name", { suppress: ["myLogger"] }, "myLogger", DROPPED],
    [
      "a suppress prefix leaves another name",
      { suppress: ["myLogger"] },
      "otherLogger.debug",
      UNNAMED,
    ],
    [
      "a suppress prefix stops at a member break",
      { suppress: ["console"] },
      "consoleWrap.method",
      UNNAMED,
    ],
    [
      "a plugin's dropCallees drop like suppress",
      { pluginDropCallees: ["pino"] },
      "pino.info",
      DROPPED,
    ],
    [
      "keep names a call suppress names",
      { suppress: ["console"], keep: ["console.error"] },
      "console.error",
      KEPT,
    ],
    [
      "keep leaves the rest of suppress in force",
      { suppress: ["console"], keep: ["console.error"] },
      "console.log",
      DROPPED,
    ],
    [
      "keep names a call the core list names",
      { keep: ["process.stdout.write"] },
      "process.stdout.write",
      KEPT,
    ],
    [
      "keep names a call a plugin's dropCallees names",
      { pluginDropCallees: ["pino"], keep: ["pino.audit"] },
      "pino.audit",
      KEPT,
    ],
    [
      "keep reads `@Name` as Name",
      { suppress: ["Transaction"], keep: ["@Transaction"] },
      "Transaction.begin",
      KEPT,
    ],
    [
      "a decomposed suppress entry drops the composed call",
      { suppress: [decomposed] },
      `${composed}.log`,
      DROPPED,
    ],
    [
      "a decomposed dropCallee drops the composed call",
      { pluginDropCallees: [decomposed] },
      `${composed}.log`,
      DROPPED,
    ],
    [
      "a decomposed keep entry names the composed call",
      { suppress: [composed], keep: [`${decomposed}.audit`] },
      `${composed}.audit`,
      KEPT,
    ],
  ])("%s", (_label, input, target, reading) => {
    expect(read(input, target)).toEqual(reading)
  })
})
