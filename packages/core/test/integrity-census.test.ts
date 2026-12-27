import { makeIR, relativePath } from "@aburi/test-support"
import type { CallCensus, CallResolutionStats, DeclinedCall, IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { checkIRIntegrity } from "../src/index"
import { makeSymbol } from "./fixtures/ir"

function irWithOneUnresolvedCall(callResolution?: CallResolutionStats): IR {
  const ir = makeIR({
    symbols: [
      makeSymbol("ts:src/a.ts#caller", { calls: [{ target: "typoed", line: 1, resolved: null }] }),
    ],
  })
  if (callResolution !== undefined) ir.stats.callResolution = callResolution
  return ir
}

function census(totalCalls: number, resolvedCalls: number, noMatch: number): CallResolutionStats {
  return {
    totalCalls,
    resolvedCalls,
    unresolved: { localScope: 0, external: 0, dynamic: 0, ambiguous: 0, noMatch },
  }
}

describe("checkIRIntegrity — callResolution census", () => {
  it("accepts a census that matches symbols[]", () => {
    expect(checkIRIntegrity(irWithOneUnresolvedCall(census(1, 0, 1)))).toEqual([])
  })

  it("stays silent when the Document carries no census", () => {
    expect(checkIRIntegrity(irWithOneUnresolvedCall())).toEqual([])
  })

  it.each<[string, CallResolutionStats, string]>([
    [
      "a totalCalls that disagrees with symbols[]",
      census(7, 0, 7),
      "stats.callResolution.totalCalls",
    ],
    [
      "a resolvedCalls that disagrees with symbols[]",
      census(1, 1, 0),
      "stats.callResolution.resolvedCalls",
    ],
    [
      "buckets that do not sum to the unresolved remainder",
      census(1, 0, 0),
      "stats.callResolution.unresolved",
    ],
  ])("flags %s", (_what, stats, subject) => {
    const violations = checkIRIntegrity(irWithOneUnresolvedCall(stats))
    expect(violations.filter((v) => v.invariant === 15).map((v) => v.subject)).toEqual([subject])
  })
})

/** One unresolved call in an authored file, and one in a file whose Symbol carries the mark. */
function irWithAGeneratedFile(callResolution: CallResolutionStats | undefined, marked = true): IR {
  const ir = makeIR({
    symbols: [
      makeSymbol("ts:src/a.ts#caller", { calls: [{ target: "typoed", line: 1, resolved: null }] }),
      makeSymbol("ts:src/client.ts#request", {
        calls: [{ target: "fetchy", line: 1, resolved: null }],
        ...(marked ? { inGeneratedFile: true } : {}),
      }),
    ],
  })
  if (callResolution !== undefined) ir.stats.callResolution = callResolution
  return ir
}

function withGenerated(whole: CallResolutionStats, generated: CallCensus): CallResolutionStats {
  return { ...whole, generated }
}

describe("checkIRIntegrity — the generated files' census", () => {
  it("accepts a generated block that matches the marked Symbols", () => {
    expect(
      checkIRIntegrity(irWithAGeneratedFile(withGenerated(census(2, 0, 2), census(1, 0, 1)))),
    ).toEqual([])
  })

  it.each<[string, IR, string[]]>([
    [
      "a marked Symbol beside a census with no generated block",
      irWithAGeneratedFile(census(2, 0, 2)),
      ["stats.callResolution.generated"],
    ],
    [
      "a marked Symbol beside no census at all",
      irWithAGeneratedFile(undefined),
      ["stats.callResolution"],
    ],
    [
      "a generated block beside no marked Symbol",
      irWithAGeneratedFile(withGenerated(census(2, 0, 2), census(1, 0, 1)), false),
      ["stats.callResolution.generated", "stats.callResolution.generated.totalCalls"],
    ],
    [
      "a generated block that counts calls the marked Symbols do not carry",
      irWithAGeneratedFile(withGenerated(census(2, 0, 2), census(2, 0, 2))),
      ["stats.callResolution.generated.totalCalls"],
    ],
    [
      "a generated bucket larger than the whole's",
      irWithAGeneratedFile(
        withGenerated(census(2, 0, 2), {
          totalCalls: 1,
          resolvedCalls: 0,
          unresolved: { localScope: 0, external: 0, dynamic: 1, ambiguous: 0, noMatch: 0 },
        }),
      ),
      ["stats.callResolution.generated.unresolved"],
    ],
  ])("flags %s", (_what, ir, subjects) => {
    const violations = checkIRIntegrity(ir)
    expect(violations.filter((v) => v.invariant === 15).map((v) => v.subject)).toEqual(subjects)
  })
})

type SkippedFiles = NonNullable<IR["stats"]["skippedFiles"]>

/** A Document that found three files and parsed one, unless `stats` says otherwise. */
function documentWith(stats: Partial<IR["stats"]>): IR {
  const ir = makeIR()
  ir.stats = { ...ir.stats, totalFiles: 3, parsedFiles: 1, ...stats }
  return ir
}

function censusViolations(ir: IR): string[] {
  return checkIRIntegrity(ir)
    .filter((violation) => violation.invariant === 21)
    .map((violation) => violation.message)
}

function invariantsBroken(skippedFiles: SkippedFiles): number[] {
  return checkIRIntegrity(documentWith({ totalFiles: 2, parsedFiles: 0, skippedFiles })).map(
    (violation) => violation.invariant,
  )
}

describe("checkIRIntegrity — skippedFiles census", () => {
  it.each<[string, Partial<IR["stats"]>]>([
    [
      "one entry per file found and not parsed",
      {
        skippedFiles: [
          { path: "a.stub", reason: "over-size" },
          { path: "b.stub", reason: "parse-failed" },
        ],
      },
    ],
    ["no list at all, however many files went unparsed", {}],
    ["no list when every file found was parsed", { totalFiles: 2, parsedFiles: 2 }],
  ])("accepts %s", (_label, stats) => {
    expect(censusViolations(documentWith(stats))).toEqual([])
  })

  it.each<[string, Partial<IR["stats"]>, string]>([
    [
      "a file missing from the list",
      { skippedFiles: [{ path: "a.stub", reason: "over-size" }] },
      "names 1 file(s) but totalFiles - parsedFiles is 2",
    ],
    [
      "a file named twice",
      {
        skippedFiles: [
          { path: "a.stub", reason: "over-size" },
          { path: "a.stub", reason: "parse-failed" },
        ],
      },
      "more than once",
    ],
    [
      "more files parsed than found",
      { totalFiles: 1, parsedFiles: 2 },
      "cannot parse more files than it found",
    ],
  ])("refuses %s", (_label, stats, message) => {
    expect(censusViolations(documentWith(stats))).toEqual([expect.stringContaining(message)])
  })

  it("reports both faults when a list sits beside more files parsed than found", () => {
    const ir = documentWith({
      totalFiles: 1,
      parsedFiles: 2,
      skippedFiles: [{ path: "a.stub", reason: "over-size" }],
    })
    expect(censusViolations(ir)).toHaveLength(2)
  })

  it.each<[string, SkippedFiles, number]>([
    [
      "out of path order",
      [
        { path: "b.stub", reason: "over-size" },
        { path: "a.stub", reason: "parse-failed" },
      ],
      11,
    ],
    [
      "absolute",
      [
        { path: "/abs/a.stub", reason: "over-size" },
        { path: "b.stub", reason: "parse-failed" },
      ],
      10,
    ],
    [
      "not in NFC",
      [
        { path: "cafe\u0301.stub", reason: "over-size" },
        { path: "z.stub", reason: "parse-failed" },
      ],
      19,
    ],
  ])(
    "holds the paths to the rule every path-bearing array obeys: refuses them %s",
    (_label, list, invariant) => {
      expect(invariantsBroken(list)).toContain(invariant)
    },
  )
})

describe("checkIRIntegrity — every declined call stayed a call", () => {
  const OWNER = "ts:src/a.ts#owner"
  const declined: DeclinedCall = {
    symbolId: OWNER,
    target: "t.procedure.query",
    line: 4,
    plugin: "effects-trpc",
    reason: "effects-plugin:trpc:procedure-query",
  }

  function documentDeclining(entry: DeclinedCall, owner = makeSymbol(OWNER, { calls: [] })): IR {
    const ir = makeIR({ symbols: [owner] })
    ir.stats.declinedCalls = [entry]
    return ir
  }

  function stayViolations(ir: IR): string[] {
    return checkIRIntegrity(ir)
      .filter((violation) => violation.invariant === 22)
      .map((violation) => violation.message)
  }

  it("accepts a decline whose call the owner's calls[] holds", () => {
    const owner = makeSymbol(OWNER, {
      calls: [{ target: declined.target, line: declined.line, resolved: null }],
    })
    expect(checkIRIntegrity(documentDeclining(declined, owner))).toEqual([])
  })

  it.each<[string, DeclinedCall, ReturnType<typeof makeSymbol>, string]>([
    [
      "a Symbol the Document does not hold",
      { ...declined, symbolId: "ts:src/a.ts#gone" },
      makeSymbol(OWNER),
      't.procedure.query (L4) [effects-trpc] names "ts:src/a.ts#gone", which is not a Symbol in symbols[]',
    ],
    [
      "a dropped Symbol",
      declined,
      makeSymbol(OWNER, { dropped: true, dropReason: "pure DTO" }),
      't.procedure.query (L4) [effects-trpc] names the dropped Symbol "ts:src/a.ts#owner", which carries no calls',
    ],
    [
      "a call on another line",
      declined,
      makeSymbol(OWNER, { calls: [{ target: declined.target, line: 5, resolved: null }] }),
      't.procedure.query (L4) [effects-trpc] is not among the calls[] of "ts:src/a.ts#owner"; a call no plugin classified stays a call',
    ],
    [
      "another call on the same line, as a chain writes one",
      declined,
      makeSymbol(OWNER, {
        calls: [{ target: "t.procedure.input.query", line: 4, resolved: null }],
      }),
      't.procedure.query (L4) [effects-trpc] is not among the calls[] of "ts:src/a.ts#owner"; a call no plugin classified stays a call',
    ],
    [
      "a call the owner records as an effect",
      declined,
      makeSymbol(OWNER, {
        effects: [
          {
            id: "network.rpc",
            target: declined.target,
            line: 4,
            plugin: "p",
            confidence: "high",
            derivedBy: "d",
          },
        ],
      }),
      't.procedure.query (L4) [effects-trpc] is not among the calls[] of "ts:src/a.ts#owner"; a call no plugin classified stays a call',
    ],
  ])("flags a decline naming %s", (_what, entry, owner, message) => {
    expect(stayViolations(documentDeclining(entry, owner))).toEqual([message])
  })
})

type ModuleDirectivesList = NonNullable<IR["moduleDirectives"]>

function opening(file: string, ...directives: string[]): ModuleDirectivesList[number] {
  return { file: relativePath(file), directives }
}

describe("checkIRIntegrity — moduleDirectives", () => {
  const declaring = (...moduleDirectives: ModuleDirectivesList): IR => ({
    ...documentWith({
      totalFiles: 3,
      parsedFiles: 2,
      skippedFiles: [{ path: "lost.stub", reason: "over-size" }],
    }),
    moduleDirectives,
  })

  it("accepts files in path order, one with two directives", () => {
    expect(
      checkIRIntegrity(
        declaring(opening("a.stub", "use cache", "use server"), opening("b.stub", "use client")),
      ),
    ).toEqual([])
  })

  it.each<[string, ModuleDirectivesList, number]>([
    ["out of path order", [opening("b.stub", "use client"), opening("a.stub", "use client")], 11],
    ["naming a file twice", [opening("a.stub", "use client"), opening("a.stub", "use cache")], 11],
    ["whose directives are out of order", [opening("a.stub", "use server", "use cache")], 11],
    ["naming a file that was skipped", [opening("lost.stub", "use client")], 28],
    ["naming a file with no directive", [opening("a.stub")], 28],
    ["whose path leaves the workspace", [opening("../a.stub", "use client")], 10],
    ["whose path is not in NFC", [opening("e\u0301.stub", "use client")], 19],
    ["whose directive is not in NFC", [opening("a.stub", "use e\u0301")], 19],
  ])("refuses a list %s", (_label, files, invariant) => {
    expect(checkIRIntegrity(declaring(...files)).map((v) => v.invariant)).toEqual([invariant])
  })
})

type PartlyReadFiles = NonNullable<IR["stats"]["partlyReadFiles"]>

function partlyRead(path: string): PartlyReadFiles[number] {
  return { path, errorCount: 1, firstErrorLine: 1, contentHash: "0123456789ab" }
}

describe("checkIRIntegrity — partlyReadFiles", () => {
  const readInPart = (...partlyReadFiles: PartlyReadFiles) =>
    documentWith({
      totalFiles: 3,
      parsedFiles: 2,
      skippedFiles: [{ path: "lost.stub", reason: "over-size" }],
      partlyReadFiles,
    })

  it("accepts files in path order, beside one that was skipped", () => {
    expect(checkIRIntegrity(readInPart(partlyRead("a.stub"), partlyRead("b.stub")))).toEqual([])
  })

  it.each<[string, PartlyReadFiles, number]>([
    ["out of path order", [partlyRead("b.stub"), partlyRead("a.stub")], 11],
    ["naming a file twice", [partlyRead("a.stub"), partlyRead("a.stub")], 21],
    ["naming a file that was skipped", [partlyRead("lost.stub")], 21],
    ["whose path leaves the workspace", [partlyRead("../a.stub")], 10],
    ["whose path is not in NFC", [partlyRead("e\u0301.stub")], 19],
  ])("refuses a list %s", (_label, files, invariant) => {
    expect(checkIRIntegrity(readInPart(...files)).map((v) => v.invariant)).toEqual([invariant])
  })
})
