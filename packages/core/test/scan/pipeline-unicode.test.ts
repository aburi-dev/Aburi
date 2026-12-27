import { makeCall, sig } from "@aburi/test-support"
import type { CallCandidate, ImportEdge } from "@aburi/types"
import { describe, expect, it } from "vitest"
import type { ExtractedFile } from "../../src"
import { makeCallSiteKey } from "../../src/call-site"
import {
  extractOneSymbol,
  type OneSymbolFile,
  runPipeline,
  stubCandidate,
  stubEffectsPlugin,
  stubLanguagePlugin,
} from "../fixtures/plugins"

const decomposed = "café".normalize("NFD")
const composed = decomposed.normalize("NFC")

const emitting = stubEffectsPlugin("effects-loud", () => ({
  effectId: "event.publish",
  confidence: "high",
  derivedBy: "effects-loud:hit",
}))

function importing(spelling: string): ImportEdge {
  return {
    source: `./${spelling}`,
    symbols: [`${spelling} as ${spelling}Local`],
    namespaceBinding: spelling,
    typeOnlyLocals: [`${spelling}Local`],
    line: 1,
    dynamic: false,
    reexports: [{ imported: spelling, exported: `${spelling}Out` }],
  }
}

function bareDecorator(name: string) {
  return { name, raw: `@${decomposed}()`, arguments: [], boundary: false, line: 1 }
}

const HANDED_NOTHING = { argumentCount: 0, literalArgs: [] }

type Row = [string, OneSymbolFile, (file: ExtractedFile) => unknown, unknown]

describe("runFilePipeline — Unicode normalization at the plugin boundary", () => {
  it("uses a genuinely decomposed fixture, so the cases below are not vacuous", () => {
    expect([...decomposed].map((c) => c.codePointAt(0))).toEqual([0x63, 0x61, 0x66, 0x65, 0x301])
    expect([...composed].map((c) => c.codePointAt(0))).toEqual([0x63, 0x61, 0x66, 0xe9])
  })

  it.each<Row>([
    [
      "the name",
      { candidate: stubCandidate(decomposed, { id: `stub:test.stub#${composed}` }) },
      (file) => file.symbols[0]?.name,
      composed,
    ],
    [
      "the name an export clause gives",
      { candidate: stubCandidate("Fn", { derivedBy: [`export-clause:${decomposed}`] }) },
      (file) => file.symbols[0]?.derivedBy,
      [`export-clause:${composed}`],
    ],
    [
      "source.file",
      {
        candidate: stubCandidate("Fn", {
          source: { ...stubCandidate("Fn").source, file: `${decomposed}.stub` },
        }),
      },
      (file) => file.symbols[0]?.source.file,
      `${composed}.stub`,
    ],
    [
      "signature.inputs[].name and .bindings",
      {
        candidate: stubCandidate("Fn", {
          signature: sig({
            inputs: [
              { name: `{ ${decomposed} }`, type: "", bindings: ["a", decomposed] },
              { name: decomposed, type: "" },
            ],
          }),
        }),
      },
      (file) => file.symbols[0]?.signature?.inputs,
      [
        { name: `{ ${composed} }`, type: "", bindings: ["a", composed] },
        { name: composed, type: "" },
      ],
    ],
    [
      "signature.receiverName",
      { candidate: stubCandidate("Fn", { signature: { ...sig(), receiverName: decomposed } }) },
      (file) => file.symbols[0]?.signature?.receiverName,
      composed,
    ],
    [
      "an overload's parameter names",
      {
        candidate: stubCandidate("Fn", {
          signature: sig({ overloads: [sig({ inputs: [{ name: decomposed, type: "" }] })] }),
        }),
      },
      (file) => file.symbols[0]?.signature?.overloads?.map(({ inputs }) => inputs),
      [[{ name: composed, type: "" }]],
    ],
    [
      "decorators[].name, adding no qualifier key to a bare one",
      { candidate: stubCandidate("Fn", { decorators: [bareDecorator(decomposed)] }) },
      (file) => file.symbols[0]?.decorators,
      [{ ...bareDecorator(composed) }],
    ],
    [
      "decorators[].qualifier",
      {
        candidate: stubCandidate("Fn", {
          decorators: [{ ...bareDecorator("Controller"), qualifier: decomposed }],
        }),
      },
      (file) => file.symbols[0]?.decorators.map((d) => d.qualifier),
      [composed],
    ],
    [
      "a class's superclass and instance members",
      {
        candidate: stubCandidate("Fn", {
          kind: "class",
          superclass: `${decomposed}.Base`,
          instanceMembers: [decomposed, "find"],
        }),
      },
      (file) => file.classHeritages.map(([, heritage]) => heritage),
      [{ superclass: `${composed}.Base`, instanceMembers: [composed, "find"] }],
    ],
    [
      "a variable's value type",
      { candidate: stubCandidate("Fn", { kind: "const", valueType: `${decomposed}.Manager` }) },
      (file) => file.valueTypes.map(([, type]) => type),
      [`${composed}.Manager`],
    ],
    [
      "what a function's call gives back",
      {
        candidate: stubCandidate("Fn", {
          returns: { call: { target: `${decomposed}.create`, line: 4 } },
        }),
      },
      (file) => file.returnSources.map(([, returns]) => returns),
      [{ callSite: makeCallSiteKey("test.stub", 4, `${composed}.create`) }],
    ],
    [
      "the call a receiver is the result of",
      {
        body: {
          rules: [],
          calls: [
            makeCall({
              target: "s.run",
              line: 3,
              receiverCall: { target: `${decomposed}.make`, line: 2 },
            }),
          ],
        },
      },
      (file) => file.receiverCalls.map(([, site]) => site),
      [makeCallSiteKey("test.stub", 2, `${composed}.make`)],
    ],
    [
      "an unclassified call target",
      { body: { rules: [], calls: [makeCall({ target: `${decomposed}.doWork` })] } },
      (file) => file.symbols[0]?.calls.map((c) => c.target),
      [`${composed}.doWork`],
    ],
    [
      "a classified effect target",
      {
        effects: [emitting],
        body: { rules: [], calls: [makeCall({ target: `${decomposed}.emit` })] },
      },
      (file) => file.symbols[0]?.effects.map((e) => e.target),
      [`${composed}.emit`],
    ],
    [
      "the import edges",
      { imports: [importing(decomposed)] },
      (file) => file.imports,
      [importing(composed)],
    ],
  ])("normalizes %s", async (_field, setup, read, expected) => {
    expect(read(await extractOneSymbol(setup))).toStrictEqual(expected)
  })

  it.each<Row>([
    [
      "decorators[].raw",
      { candidate: stubCandidate("Fn", { decorators: [bareDecorator(decomposed)] }) },
      (file) => file.symbols[0]?.decorators[0]?.raw,
      `@${decomposed}()`,
    ],
    [
      "the signature's type strings",
      {
        candidate: stubCandidate("Fn", {
          signature: sig({ inputs: [{ name: "x", type: decomposed }], outputs: [decomposed] }),
        }),
      },
      (file) => [file.symbols[0]?.signature?.inputs[0]?.type, file.symbols[0]?.signature?.outputs],
      [decomposed, [decomposed]],
    ],
    [
      "the Symbol id, for the integrity check to judge",
      { candidate: stubCandidate("Fn", { id: `stub:test.stub#${decomposed}` }) },
      (file) => file.symbols[0]?.id,
      `stub:test.stub#${decomposed}`,
    ],
  ])("leaves %s as the plugin wrote it", async (_field, setup, read, expected) => {
    expect(read(await extractOneSymbol(setup))).toStrictEqual(expected)
  })

  it.each([
    [
      "a superclass that is not a string, which names no heritage",
      { superclass: null as never },
      [],
    ],
    [
      "instance members that are not strings, which name none",
      { superclass: "Base", instanceMembers: [7 as never] },
      [{ superclass: "Base", instanceMembers: [] }],
    ],
    [
      "a superclass on a Symbol that is no class",
      { kind: "function" as const, superclass: "Base" },
      [],
    ],
  ])("keeps the file and reads %s", async (_case, heritage, expected) => {
    const file = await extractOneSymbol({
      candidate: stubCandidate("Fn", { kind: "class", ...heritage }),
    })
    expect(file.symbols).toHaveLength(1)
    expect(file.classHeritages.map(([, read]) => read)).toEqual(expected)
  })

  it.each(["const", "variable"] as const)("reads the value type of a `%s`", async (kind) => {
    const file = await extractOneSymbol({
      candidate: stubCandidate("Fn", { kind, valueType: "Manager" }),
    })
    expect(file.valueTypes).toEqual([["stub:test.stub#Fn", "Manager"]])
  })

  it.each([
    [
      "a function's named type",
      { kind: "function" as const, returns: { type: "Manager" } },
      { type: "Manager" },
    ],
    [
      "a variable's reference",
      { kind: "const" as const, returns: { reference: "B.create" } },
      { reference: "B.create" },
    ],
  ])("reads what a call of %s gives back", async (_case, written, expected) => {
    const file = await extractOneSymbol({ candidate: stubCandidate("Fn", written) })
    expect(file.returnSources).toEqual([["stub:test.stub#Fn", expected]])
  })

  it.each([
    ["a type that is not a string", { kind: "function" as const, returns: { type: 7 } as never }],
    [
      "a call with no line",
      { kind: "method" as const, returns: { call: { target: "f" } } as never },
    ],
    ["a reference on a function", { kind: "function" as const, returns: { reference: "f" } }],
    ["a type on a variable", { kind: "const" as const, returns: { type: "Manager" } }],
  ])("keeps the file and reads nothing a call gives back from %s", async (_case, written) => {
    const file = await extractOneSymbol({ candidate: stubCandidate("Fn", written) })
    expect(file.symbols).toHaveLength(1)
    expect(file.returnSources).toEqual([])
  })

  it.each([
    ["a value type that is not a string", { kind: "const" as const, valueType: 7 as never }],
    ["a value type on a Symbol that is no variable", { kind: "function" as const, valueType: "M" }],
  ])("keeps the file and reads no type from %s", async (_case, written) => {
    const file = await extractOneSymbol({ candidate: stubCandidate("Fn", written) })
    expect(file.symbols).toHaveLength(1)
    expect(file.valueTypes).toEqual([])
  })

  it("normalizes the import edges of a file the parse refused, too", async () => {
    const result = await runPipeline({
      language: stubLanguagePlugin({
        parseFile: async () => ({ tree: null, errors: [], imports: [importing(decomposed)] }),
      }),
    })
    expect(result).toMatchObject({ kind: "parse-failed", imports: [importing(composed)] })
  })

  it.each([
    [
      "the target and the receiver type",
      { target: `${decomposed}.emit`, receiverType: decomposed },
      { target: `${composed}.emit`, receiverType: composed },
    ],
    [
      "the receiver type where the target needs nothing",
      { target: "this.bus.emit", receiverType: decomposed },
      { target: "this.bus.emit", receiverType: composed },
    ],
    [
      "the target of a call with no receiver type",
      { target: `${decomposed}.emit` },
      { target: `${composed}.emit` },
    ],
    [
      "what the receiver's members are read off",
      {
        target: "x.a.run",
        receiverRootType: decomposed,
        receiverRootCall: { target: decomposed, line: 2 },
        receiverRootAwaitedCall: { target: decomposed, line: 3 },
        headParameter: { index: 0, key: decomposed },
      },
      {
        target: "x.a.run",
        receiverRootType: composed,
        receiverRootCall: { target: composed, line: 2 },
        receiverRootAwaitedCall: { target: composed, line: 3 },
        headParameter: { index: 0, key: composed },
      },
    ],
    [
      "what the callee itself holds",
      { target: "x", calleeType: decomposed, calleeCall: { target: decomposed, line: 2 } },
      { target: "x", calleeType: composed, calleeCall: { target: composed, line: 2 } },
    ],
    [
      "the call whose awaited result is called",
      { target: "x", calleeAwaitedCall: { target: decomposed, line: 2 } },
      { target: "x", calleeAwaitedCall: { target: composed, line: 2 } },
    ],
    [
      "the calls before the one that gave its receiver, and what they are made on",
      {
        target: "x.run",
        receiverAwaitedCall: {
          target: "x.open",
          line: 1,
          receiverCall: { target: decomposed, line: 2, receiverType: decomposed },
          receiverRootType: decomposed,
          receiverRootCall: { target: decomposed, line: 1 },
          receiverRootAwaitedCall: { target: decomposed, line: 1 },
        },
      },
      {
        target: "x.run",
        receiverAwaitedCall: {
          target: "x.open",
          line: 1,
          receiverCall: { target: composed, line: 2, receiverType: composed },
          receiverRootType: composed,
          receiverRootCall: { target: composed, line: 1 },
          receiverRootAwaitedCall: { target: composed, line: 1 },
        },
      },
    ],
    [
      "the classes its arguments construct",
      { target: "publish", constructedArgs: [null, decomposed] },
      { target: "publish", constructedArgs: [null, composed] },
    ],
    [
      "the class of a construction it is handed",
      { target: "send", constructionArgs: [{ ...HANDED_NOTHING, target: decomposed }, null] },
      { target: "send", constructionArgs: [{ ...HANDED_NOTHING, target: composed }, null] },
    ],
    [
      "the members called in place on its result",
      { target: "make", chainedCalls: [decomposed, "run"] },
      { target: "make", chainedCalls: [composed, "run"] },
    ],
  ])("hands every classifier the normalized call: %s", async (_label, written, normalized) => {
    const seen: CallCandidate[] = []
    await extractOneSymbol({
      effects: [
        stubEffectsPlugin("effects-watch", (handed) => {
          seen.push(handed)
          return null
        }),
      ],
      body: { rules: [], calls: [makeCall(written)] },
    })
    expect(seen).toStrictEqual([makeCall(normalized)])
  })

  it("hands a classifier the plugin's own call when nothing needed normalizing", async () => {
    const seen: CallCandidate[] = []
    const call = makeCall({
      target: "helper.doWork",
      receiverCall: { target: "make", line: 1, receiverCall: { target: "open", line: 1 } },
    })
    await extractOneSymbol({
      effects: [
        stubEffectsPlugin("effects-watch", (handed) => {
          seen.push(handed)
          return null
        }),
      ],
      body: { rules: [], calls: [call] },
    })
    expect(seen[0]).toBe(call)
  })
})
