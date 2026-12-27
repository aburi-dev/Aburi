import { errorFrom, makeCall, rule, symbolId } from "@aburi/test-support"
import type { ImportEdge, Symbol as IRSymbol, Rule } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { CoreError, shapeFingerprint, ZERO_FINGERPRINT } from "../../src"
import {
  extractOneSymbol,
  type OneSymbolFile,
  stubCandidate,
  stubEffectsPlugin,
} from "../fixtures/plugins"

const SHELTER_FIELDS = [{ name: "cats", text: "cats = []" }]

const emitting = stubEffectsPlugin("effects-loud", (call) => ({
  effectId: "event.publish",
  confidence: "high",
  derivedBy: `effects-loud:${call.target}`,
}))

describe("runFilePipeline — list fields leave in line order", () => {
  it.each<[string, OneSymbolFile, (symbol: IRSymbol) => unknown[], unknown[]]>([
    [
      "calls[]",
      {
        body: {
          rules: [],
          calls: [
            makeCall({ target: "zeta.doWork", line: 20 }),
            makeCall({ target: "alpha.doWork", line: 40 }),
            makeCall({ target: "mid.doWork", line: 10 }),
          ],
        },
      },
      (symbol) => symbol.calls.map((c) => c.target),
      ["mid.doWork", "zeta.doWork", "alpha.doWork"],
    ],
    [
      "effects[]",
      {
        effects: [emitting],
        body: {
          rules: [],
          calls: [
            makeCall({ target: "zeta.emit", line: 15 }),
            makeCall({ target: "alpha.emit", line: 60 }),
          ],
        },
      },
      (symbol) => symbol.effects.map((e) => e.target),
      ["zeta.emit", "alpha.emit"],
    ],
    [
      "decorators[]",
      {
        candidate: stubCandidate("Fn", {
          decorators: [
            { name: "Later", raw: "@Later()", arguments: [], boundary: false, line: 30 },
            { name: "Earlier", raw: "@Earlier()", arguments: [], boundary: false, line: 5 },
          ],
        }),
      },
      (symbol) => symbol.decorators.map((d) => d.name),
      ["Earlier", "Later"],
    ],
    [
      "rules[]",
      {
        body: {
          rules: [
            rule({ type: "throw", line: 9, what: "Error" }),
            rule({ type: "guard", line: 3, condition: "x" }),
          ],
          calls: [],
        },
      },
      (symbol) => symbol.rules.map((r) => r.line),
      [3, 9],
    ],
  ])(
    "orders %s by line, whatever order the plugin produced it in",
    async (_field, file, read, expected) => {
      const { symbols } = await extractOneSymbol(file)
      expect(read(symbols[0] as IRSymbol)).toEqual(expected)
    },
  )

  it.each<[string, (symbol: IRSymbol) => string[], NonNullable<OneSymbolFile["effects"]>]>([
    ["calls[]", (symbol) => symbol.calls.map((c) => c.target), []],
    ["effects[]", (symbol) => symbol.effects.map((e) => e.target), [emitting]],
  ])("keeps %s on one line in the order the plugin wrote them", async (_field, read, effects) => {
    const { symbols } = await extractOneSymbol({
      effects,
      body: {
        rules: [],
        calls: [
          makeCall({ target: "third.hit", line: 10 }),
          makeCall({ target: "first.hit", line: 10 }),
          makeCall({ target: "second.hit", line: 10 }),
        ],
      },
    })
    expect(read(symbols[0] as IRSymbol)).toEqual(["third.hit", "first.hit", "second.hit"])
  })

  it("moves the logic fingerprint when two effects on one line swap", async () => {
    const logicOf = async (targets: readonly string[]) => {
      const calls = targets.map((target) => makeCall({ target, line: 4 }))
      const { symbols } = await extractOneSymbol({
        effects: [emitting],
        body: { rules: [], calls },
      })
      return symbols[0]?.fingerprint.logic
    }

    expect(await logicOf(["b.log", "a.save"])).not.toBe(await logicOf(["a.save", "b.log"]))
  })
})

describe("runFilePipeline — the Symbol record", () => {
  it("writes a plugin's long, multi-line rule strings in their normalized, truncated form", async () => {
    const { symbols } = await extractOneSymbol({
      body: {
        rules: [
          rule({ type: "guard", line: 3, condition: `a ||\n    ${"x".repeat(200)}` }),
          rule({ type: "throw", line: 4, what: "make({\n  code })" }),
        ],
        calls: [],
      },
    })
    expect(symbols[0]?.rules.map((r) => [r.condition, r.what])).toEqual([
      [`a || ${"x".repeat(115)}...`, null],
      [null, "make({ code })"],
    ])
  })

  it.each([
    [
      "carries no language prefix",
      stubCandidate("Fn", { id: symbolId("no-colon-here") }),
      "does not carry a language prefix",
    ],
    [
      "opens with a language other than the plugin's",
      stubCandidate("Fn", { id: symbolId("py:src/a.stub#Fn") }),
      'Symbol id "py:src/a.stub#Fn" opens with the language "py", but plugin "lang-stub" declares languageId "stub"',
    ],
    [
      "opens with a language other than the plugin's, on a Symbol the pipeline drops",
      stubCandidate("Shape", { kind: "interface", id: symbolId("py:src/a.stub#Shape") }),
      'Symbol id "py:src/a.stub#Shape" opens with the language "py", but plugin "lang-stub" declares languageId "stub"',
    ],
  ])("refuses a Symbol id that %s, ending the run", async (_, candidate, message) => {
    const thrown = await errorFrom(CoreError, () => extractOneSymbol({ candidate }))
    expect(thrown).toMatchObject({ code: "scan-plugin-misconfigured", value: candidate.id })
    expect(thrown.message).toContain(message)
  })

  it("records a dropped Symbol without walking its body, and with a zero fingerprint", async () => {
    const walked: string[] = []
    const { symbols } = await extractOneSymbol({
      candidate: stubCandidate("Shape", { kind: "interface" }),
      language: {
        walkBody: (symbol) => {
          walked.push(symbol.name)
          return {
            rules: [rule({ type: "guard", condition: "x" })],
            calls: [makeCall({ target: "x.y" })],
          }
        },
      },
    })

    expect(walked).toEqual([])
    expect(symbols[0]).toMatchObject({
      dropped: true,
      rules: [],
      effects: [],
      calls: [],
      fingerprint: { api: ZERO_FINGERPRINT, logic: ZERO_FINGERPRINT, syntax: ZERO_FINGERPRINT },
    })
  })

  it("records a dropped data model's members normalized, sorted and hashed", async () => {
    const { symbols } = await extractOneSymbol({
      candidate: stubCandidate("Shape", { kind: "interface" }),
      language: {
        describeShape: () => [
          { name: "total", text: "total:   number" },
          { name: "caf\u0065\u0301", text: " cafe\u0301:\n string " },
          { name: "blank", text: "   " },
          { name: "id", text: "id: string" },
        ],
      },
    })
    const shape = [
      { name: "caf\u00e9", text: "caf\u00e9: string" },
      { name: "id", text: "id: string" },
      { name: "total", text: "total: number" },
    ]
    expect(symbols[0]?.shape).toEqual(shape)
    expect(symbols[0]?.fingerprint).toEqual({
      api: ZERO_FINGERPRINT,
      logic: ZERO_FINGERPRINT,
      syntax: ZERO_FINGERPRINT,
      shape: shapeFingerprint(shape),
    })
  })

  it.each<[string, OneSymbolFile]>([
    [
      "a dropped Symbol its plugin answers null for",
      {
        candidate: stubCandidate("Shape", { kind: "interface" }),
        language: { describeShape: () => null },
      },
    ],
    [
      "a dropped Symbol of a plugin that describes none",
      { candidate: stubCandidate("Shape", { kind: "interface" }) },
    ],
    ["a kept Symbol its plugin answers null for", { language: { describeShape: () => null } }],
  ])("records no shape for %s", async (_, file) => {
    const { symbols } = await extractOneSymbol(file)
    expect(symbols[0]).not.toHaveProperty("shape")
    expect(symbols[0]?.fingerprint).not.toHaveProperty("shape")
  })

  it("records the members of a kept Symbol's data shapes beside its own fingerprints", async () => {
    const shape = [{ name: "id", text: "id: string" }]
    const { symbols } = await extractOneSymbol({ language: { describeShape: () => shape } })

    expect(symbols[0]?.shape).toEqual(shape)
    expect(symbols[0]?.fingerprint).toEqual({
      api: expect.not.stringMatching(ZERO_FINGERPRINT),
      logic: expect.not.stringMatching(ZERO_FINGERPRINT),
      syntax: expect.not.stringMatching(ZERO_FINGERPRINT),
      shape: shapeFingerprint(shape),
    })
  })

  it("records a kept class's data members normalized and sorted, beside fingerprints that do not read them", async () => {
    const declared = (fields: unknown) =>
      extractOneSymbol({
        candidate: stubCandidate("Shelter", { kind: "class", fields: fields as never }),
      })
    const { symbols } = await declared([
      { name: "total", text: "static   total:\n number = 0", static: true },
      { name: "caf\u0065\u0301", text: "caf\u0065\u0301 = 1" },
      { name: "blank", text: "   " },
      { name: "", text: "x = 1" },
      { name: "count", text: 7 },
      { name: "kind", text: "kind = 1", static: "yes" },
      "owner",
    ])
    const { symbols: without } = await declared(undefined)

    expect(symbols[0]?.fields).toEqual([
      { name: "caf\u00e9", text: "caf\u00e9 = 1" },
      { name: "kind", text: "kind = 1" },
      { name: "total", text: "static total: number = 0", static: true },
    ])
    expect(symbols[0]?.fingerprint).toEqual(without[0]?.fingerprint)
  })

  it.each<[string, OneSymbolFile]>([
    [
      "a kept Symbol that is no class",
      { candidate: stubCandidate("Fn", { fields: SHELTER_FIELDS }) },
    ],
    [
      "a dropped class",
      {
        candidate: stubCandidate("Shelter", { kind: "class", fields: SHELTER_FIELDS }),
        language: { symbolDropHint: () => ({ reason: "class (data model)", category: "B" }) },
      },
    ],
    [
      "a class that declares no data member",
      { candidate: stubCandidate("Shelter", { kind: "class", fields: [] }) },
    ],
  ])("records no data members for %s", async (_, file) => {
    const { symbols } = await extractOneSymbol(file)
    expect(symbols[0]).not.toHaveProperty("fields")
  })

  it.each<[string, unknown, string]>([
    ["no list", { name: "id", text: "id: string" }, "an object"],
    [
      "a member without a string text",
      [
        { name: "id", text: "id: string" },
        { name: "n", text: 1 },
      ],
      "a list whose member 1 is not a string name beside a string text",
    ],
  ])(
    "withdraws the file, naming the plugin, where describeShape answers %s",
    async (_, answer, said) => {
      const { symbols, fault } = await extractOneSymbol({
        language: { describeShape: () => answer as never },
      })

      expect(symbols).toEqual([])
      expect(fault).toEqual({
        code: "shape-malformed",
        message: `lang-stub.describeShape answered ${said} for stub:test.stub#Fn, where a list of members, each a string name and a string text, or null belongs`,
      })
    },
  )

  it.each<[string, unknown, string]>([
    [
      "a throw without what it throws",
      [rule({ type: "throw", line: 4 })],
      "a throw rule at line 4 whose what is null, where a string belongs",
    ],
    [
      "a switch without its condition",
      [rule({ type: "switch", line: 4 })],
      "a switch rule at line 4 whose condition is null, where a string belongs",
    ],
    ["its rules as no list", null, "rules as null, where a list of rules belongs"],
  ])("withdraws the file, naming the plugin, where walkBody writes %s", async (_, rules, said) => {
    const body = { rules: rules as Rule[], calls: [] }
    const { symbols, fault } = await extractOneSymbol({ body })

    expect(symbols).toEqual([])
    expect(fault).toEqual({
      code: "rule-malformed",
      message: `lang-stub.walkBody, walking stub:test.stub#Fn, wrote ${said}`,
    })
  })

  it.each([
    ["namespaceBinding", null, "null"],
    ["bindsIn", 3, "a number"],
  ])(
    "withdraws the file, naming the plugin, where an import edge's %s is %s",
    async (field, value, said) => {
      const written = { source: "./db", symbols: "*", line: 2, dynamic: false, [field]: value }
      const { symbols, imports, fault } = await extractOneSymbol({
        imports: [written as unknown as ImportEdge],
      })

      expect(symbols).toEqual([])
      expect(imports).toEqual([])
      expect(fault).toEqual({
        code: "import-edge-malformed",
        message: `lang-stub wrote ImportEdge.${field} as ${said} on the edge of "./db" at line 2, where a string or no key belongs`,
      })
    },
  )

  it.each<[string, unknown, string | null]>([
    ["no package", undefined, null],
    ["a package apart from its directory's", "store_test", "store_test"],
  ])("hands back %s as the file's separate package", async (_, written, separatePackage) => {
    const parsed = { tree: {}, errors: [], imports: [], separatePackage: written as string }
    const result = await extractOneSymbol({ language: { parseFile: async () => parsed } })

    expect(result.separatePackage).toBe(separatePackage)
    expect(result.symbols).toHaveLength(1)
  })

  it.each<[unknown, string]>([
    ["", '""'],
    ["a\0b", '"a\\u0000b"'],
    [3, "a number"],
    [null, "null"],
  ])(
    "withdraws the file, naming the plugin, where the parse result's separatePackage is %j",
    async (written, said) => {
      const parsed = { tree: {}, errors: [], imports: [], separatePackage: written as string }
      const { symbols, fault } = await extractOneSymbol({
        language: { parseFile: async () => parsed },
      })

      expect(symbols).toEqual([])
      expect(fault).toEqual({
        code: "separate-package-malformed",
        message: `lang-stub wrote ParseResult.separatePackage as ${said}, where a non-empty string without NUL or no key belongs`,
      })
    },
  )

  it("hands back the names a file exports, in NFC", async () => {
    const written = ["default", "cafe\u0301"]
    const parsed = { tree: {}, errors: [], imports: [], exportedNames: written }
    const result = await extractOneSymbol({ language: { parseFile: async () => parsed } })

    expect(result.exportedNames).toEqual(["default", "caf\u00e9"])
  })

  it.each<[unknown, string]>([
    ["default", "a string"],
    [["default", 3], "a list"],
    [null, "null"],
  ])(
    "withdraws the file, naming the plugin, where the parse result's exportedNames is %j",
    async (written, said) => {
      const parsed = { tree: {}, errors: [], imports: [], exportedNames: written as string[] }
      const { symbols, fault } = await extractOneSymbol({
        language: { parseFile: async () => parsed },
      })

      expect(symbols).toEqual([])
      expect(fault).toEqual({
        code: "exported-names-malformed",
        message: `lang-stub wrote ParseResult.exportedNames as ${said}, where a list of strings or no key belongs`,
      })
    },
  )

  it("hands back the directives a module opens with, in NFC, each once and ascending", async () => {
    const written = ["use server", "use cafe\u0301", "use server"]
    const parsed = { tree: {}, errors: [], imports: [], directives: written }
    const result = await extractOneSymbol({ language: { parseFile: async () => parsed } })

    expect(result.directives).toEqual(["use caf\u00e9", "use server"])
  })

  it.each<[unknown, string]>([
    ["use client", "a string"],
    [["use client", 3], "a list"],
    [[""], "a list"],
    [null, "null"],
  ])(
    "withdraws the file, naming the plugin, where the parse result's directives is %j",
    async (written, said) => {
      const parsed = { tree: {}, errors: [], imports: [], directives: written as string[] }
      const { symbols, fault } = await extractOneSymbol({
        language: { parseFile: async () => parsed },
      })

      expect(symbols).toEqual([])
      expect(fault).toEqual({
        code: "directives-malformed",
        message: `lang-stub wrote ParseResult.directives as ${said}, where a list of non-empty strings or no key belongs`,
      })
    },
  )

  it("fingerprints a kept Symbol's syntax from the AST the language plugin normalized", async () => {
    const [first, second] = await Promise.all(
      ["one-ast", "another-ast"].map((normalized) =>
        extractOneSymbol({ language: { normalizeAst: () => normalized } }),
      ),
    )
    const a = first?.symbols[0]?.fingerprint
    const b = second?.symbols[0]?.fingerprint
    expect(a?.syntax).not.toBe(b?.syntax)
    expect(a?.syntax).not.toBe(ZERO_FINGERPRINT)
    expect(a?.api).toBe(b?.api)
  })
})
