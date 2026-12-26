import { logicFingerprint } from "@aburi/core"
import irSchema from "@aburi/schema/aburi.ir.v1.json" with { type: "json" }
import {
  component,
  dependency,
  fp,
  guardedBody,
  makeIR,
  makeSymbol,
  relativePath,
  sig,
  soleChange,
  withShape,
  zeroFp,
} from "@aburi/test-support"
import {
  type DiffResult,
  IR_SCHEMA_URL,
  type Symbol as IRSymbol,
  type SkipReason,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { diffSchemaViolations } from "./diff-schema"
import { diffOf, diffSymbols, withSkipped } from "./helpers"

const changing = makeSymbol({ id: "ts:src/a.ts#A", name: "A" })
const gone = makeSymbol({ id: "ts:src/gone.ts#foo", name: "foo" })
const kept = makeSymbol({ id: "ts:src/kept.ts#kept", name: "kept" })
const TWIN = { fingerprint: fp("twin"), rules: guardedBody("tree === null") }

/** A removed duplicate of a Symbol the head keeps, beside a removal that duplicates nothing. */
function duplicateDiff(): DiffResult {
  const twin = { ...makeSymbol({ id: "ts:src/a.ts#requireTree", name: "requireTree" }), ...TWIN }
  const copy = { ...makeSymbol({ id: "ts:src/b.ts#assertTree", name: "assertTree" }), ...TWIN }
  return diffSymbols([twin, copy, gone], [twin])
}

/** A changed Symbol, a Symbol and an edge into a file head lost, and a file neither side read. */
function lossyDiff(reason: SkipReason = "parse-failed"): DiffResult {
  return diffOf(
    withSkipped(
      makeIR({
        symbols: [changing, gone, kept],
        dependencies: [dependency({ from: gone.id, to: kept.id, via: "call" })],
      }),
      [{ path: "vendor/huge.ts", reason }],
    ),
    withSkipped(makeIR({ symbols: [{ ...changing, fingerprint: fp("x") }, kept] }), [
      { path: "src/gone.ts", reason },
      { path: "vendor/huge.ts", reason },
    ]),
  )
}

/** A file the base alone read in part, one the head alone did, one the head skipped, and a renamed one both did. */
function partlyReadDiff(): DiffResult {
  const reading = (paths: string[], contentHash: string) => {
    const ir = makeIR({ symbols: [kept] })
    const partlyReadFiles = paths.map((path) => ({
      path,
      errorCount: 1,
      firstErrorLine: 3,
      contentHash,
    }))
    return { ...ir, stats: { ...ir.stats, partlyReadFiles } }
  }
  return diffOf(
    reading(["src/a.ts", "src/lost.ts", "src/old.ts"], "aaaaaaaaaaaa"),
    withSkipped(reading(["src/b.ts", "src/new.ts"], "bbbbbbbbbbbb"), [
      { path: "src/lost.ts", reason: "parse-timeout" },
    ]),
    { gitRenames: new Map([["src/old.ts", "src/new.ts"]]) },
  )
}

describe("a diff buildDiff writes validates against aburi.diff.v1", () => {
  it("with changed and unknown Symbols, an unknown edge, a file neither side read, and slices", () => {
    const diff = lossyDiff()
    expect(diff.summary).toMatchObject({ changed: 1, unknown: 1, depsUnknown: 1 })
    expect(diff.notCompared).toHaveLength(1)
    expect(diff.slices).not.toEqual([])
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it.each(irSchema.$defs.SkippedFile.properties.reason.enum)(
    "with every skip reason the IR can carry: %s",
    (reason) => {
      expect(diffSchemaViolations(lossyDiff(reason as SkipReason))).toEqual([])
    },
  )

  it("with the name-signature threshold it paired under", () => {
    const diff = diffSymbols([kept], [kept], { nameSignatureThreshold: 0.7 })
    expect(diff.matching).toEqual({ nameSignatureThreshold: 0.7 })
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it("with no Slice Node, and so an empty slices[]", () => {
    const diff = diffSymbols([kept], [kept])
    expect(diff.slices).toEqual([])
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it("with a changed Component whose three delta booleans are all false", () => {
    const diff = diffOf(
      makeIR({ components: [component({ id: "billing", name: "Billing" })] }),
      makeIR({ components: [component({ id: "billing", name: "Billing & Invoicing" })] }),
    )
    expect(diff.components.changed[0]?.delta).toEqual({
      rootsChanged: false,
      publicApiChanged: false,
      frameworksChanged: false,
      publicNames: [],
    })
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it("with a Symbol whose middleware moved", () => {
    const diff = diffSymbols(
      [{ ...kept, middleware: ["requireAdmin", "audit"] }],
      [{ ...kept, middleware: ["audit"], fingerprint: fp("x") }],
    )
    expect(soleChange(diff.symbols, "changed").delta.middleware).toEqual({
      added: [],
      removed: ["requireAdmin"],
      reordered: false,
    })
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it("with a Symbol whose rules moved and one whose rule was edited", () => {
    const [banned, admin, edited] = ["user.banned", "user.admin", "user.owner"].map((condition) =>
      guardedBody(condition),
    )
    const rules = (...bodies: (typeof kept.rules | undefined)[]) => bodies.flatMap((b) => b ?? [])
    const diff = diffSymbols(
      [
        { ...kept, rules: rules(banned, admin) },
        { ...changing, rules: rules(admin) },
      ],
      [
        { ...kept, rules: rules(admin, banned), fingerprint: fp("x") },
        { ...changing, rules: rules(edited), fingerprint: fp("y") },
      ],
    )
    expect(
      diff.symbols.map((change) => "delta" in change && change.delta.rulesMoved?.length),
    ).toEqual([0, 1])
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it("with overloads added, removed and reordered", () => {
    const taking = (type: string) => sig({ inputs: [{ name: "x", type }] })
    const overloaded = (...types: string[]) => sig({ overloads: types.map(taking) })
    const diff = diffSymbols(
      [{ ...kept, signature: overloaded("A", "B", "C") }],
      [{ ...kept, signature: overloaded("B", "A", "D"), fingerprint: fp("x") }],
    )
    expect(soleChange(diff.symbols, "changed").delta.signature?.overloads).toEqual({
      added: [taking("D")],
      removed: [taking("C")],
      reordered: true,
    })
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it("with a data model whose members were added, removed and written otherwise", () => {
    const model = makeSymbol({
      id: "ts:src/invoice.ts#Invoice",
      name: "Invoice",
      kind: "interface",
      dropped: true,
      dropReason: "interface (data model)",
      fingerprint: zeroFp(),
    })
    const diff = diffSymbols(
      [
        withShape(model, [
          { name: "amount", text: "amount: number" },
          { name: "note", text: "note: string" },
        ]),
      ],
      [
        withShape(model, [
          { name: "amount", text: "amount?: number" },
          { name: "currency", text: "currency: string" },
        ]),
      ],
    )
    expect(soleChange(diff.symbols, "changed").delta.shape).toEqual({
      added: [{ name: "currency", text: "currency: string" }],
      removed: [{ name: "note", text: "note: string" }],
      modified: [{ name: "amount", before: "amount: number", after: "amount?: number" }],
    })
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it("with the renames that account for a changed and a moved Symbol's logic, and none where the logic held", () => {
    const shelter = (file: string, field: string): IRSymbol[] => {
      const owner = makeSymbol({
        id: `ts:${file}#Shelter`,
        name: "Shelter",
        kind: "class",
        fields: [{ name: field, text: `private ${field}: string[] = []` }],
      })
      const count = makeSymbol({
        id: `ts:${file}#Shelter.count`,
        name: "Shelter.count",
        kind: "method",
        rules: guardedBody(`this.${field}.length > 0`),
      })
      return [
        owner,
        { ...count, fingerprint: { ...count.fingerprint, logic: logicFingerprint(count) } },
      ]
    }
    const diff = diffSymbols(
      [...shelter("src/a.ts", "storedCats"), ...shelter("src/old.ts", "storedCats"), kept],
      [
        ...shelter("src/a.ts", "cats"),
        ...shelter("src/new.ts", "cats"),
        { ...kept, confidence: "low" },
      ],
      { gitRenames: new Map([["src/old.ts", "src/new.ts"]]) },
    )
    const renamed = [{ kind: "field", from: "Shelter.storedCats", to: "Shelter.cats" }]
    expect(
      diff.symbols.flatMap((change) =>
        "delta" in change ? [[change.status, change.after.id, change.delta.logicRenames]] : [],
      ),
    ).toEqual([
      ["changed", "ts:src/a.ts#Shelter.count", renamed],
      ["changed", "ts:src/kept.ts#kept", []],
      ["moved+changed", "ts:src/new.ts#Shelter.count", renamed],
    ])
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it("with a Symbol whose only change is its confidence, its export names written empty", () => {
    const diff = diffSymbols([kept], [{ ...kept, confidence: "low" }])
    const { delta } = soleChange(diff.symbols, "changed")
    expect(delta.confidenceChanged).toBe(true)
    expect(delta.exportedAs).toEqual({ added: [], removed: [], modified: [] })
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it("with an unknown Symbol naming the path a renamed file was skipped under", () => {
    const diff = diffOf(
      makeIR({ symbols: [gone, kept] }),
      withSkipped(makeIR({ symbols: [kept] }), [{ path: "src/renamed.ts", reason: "over-size" }]),
      { gitRenames: new Map([["src/gone.ts", "src/renamed.ts"]]) },
    )
    expect(soleChange(diff.symbols, "unknown").lostPath).toBe("src/renamed.ts")
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it("with a removed duplicate naming its survivor, and a removal that names none", () => {
    const diff = duplicateDiff()
    expect(diff.symbols.map((change) => change.status === "removed" && change.duplicateOf)).toEqual(
      ["ts:src/a.ts#requireTree", null],
    )
    expect(diff.summary).toMatchObject({ removed: 2, removedDuplicates: 1 })
    expect(diffSchemaViolations(diff)).toEqual([])
  })

  it("naming the config each side was scanned with", () => {
    const diff = lossyDiff()
    const named = {
      ...diff,
      base: { ...diff.base, config: "main:aburi.json" },
      head: { ...diff.head, config: "aburi.json" },
    }
    expect(diffSchemaViolations(named)).toEqual([])
  })

  it("with a file neither side read under its renamed path, carrying the base's path", () => {
    const diff = diffOf(
      withSkipped(makeIR({ symbols: [kept] }), [{ path: "vendor/old.ts", reason: "over-size" }]),
      withSkipped(makeIR({ symbols: [kept] }), [{ path: "vendor/new.ts", reason: "over-size" }]),
      { gitRenames: new Map([["vendor/old.ts", "vendor/new.ts"]]) },
    )
    expect(diff.notCompared).toStrictEqual([
      {
        path: "vendor/new.ts",
        basePath: "vendor/old.ts",
        baseReason: "over-size",
        headReason: "over-size",
      },
    ])
    expect(diffSchemaViolations(diff)).toEqual([])
  })
})

describe("a diff of files read in part validates against aburi.diff.v1", () => {
  it("whichever side read one so, and under both its names when it was renamed", () => {
    const diff = partlyReadDiff()
    const once = { errorCount: 1, firstErrorLine: 3 }
    expect(diff.partlyRead).toEqual([
      { path: "src/a.ts", base: once, head: null },
      { path: "src/b.ts", base: null, head: once },
      { path: "src/lost.ts", base: once, head: { skipReason: "parse-timeout" } },
      { path: "src/new.ts", basePath: "src/old.ts", base: once, head: once },
    ])
    expect(diffSchemaViolations(diff)).toEqual([])
  })
})

/** A module that swapped its directive as it moved, and one that lost its own. */
function directivesDiff(): DiffResult {
  const opening = (directive: string, ...files: string[]) => ({
    ...makeIR({ symbols: [kept] }),
    moduleDirectives: files.map((file) => ({ file: relativePath(file), directives: [directive] })),
  })
  return diffOf(
    opening("use client", "src/lost.ts", "src/old.ts"),
    opening("use server", "src/new.ts"),
    { gitRenames: new Map([["src/old.ts", "src/new.ts"]]) },
  )
}

describe("a diff of modules whose directives changed validates against aburi.diff.v1", () => {
  it("under both its names when one was renamed", () => {
    const diff = directivesDiff()
    expect(diff.moduleDirectives).toEqual([
      { file: "src/lost.ts", added: [], removed: ["use client"] },
      {
        file: "src/new.ts",
        baseFile: "src/old.ts",
        added: ["use server"],
        removed: ["use client"],
      },
    ])
    expect(diffSchemaViolations(diff)).toEqual([])
  })
})

describe("a diff written before a field existed still validates", () => {
  it.each(["confidenceChanged", "exportedAs"] as const)("without %s on a delta", (field) => {
    const diff = diffSymbols([kept], [{ ...kept, confidence: "low" }])
    const change = soleChange(diff.symbols, "changed")
    const { [field]: _, ...delta } = change.delta
    expect(diffSchemaViolations({ ...diff, symbols: [{ ...change, delta }] })).toEqual([])
  })

  it("without dependencies.unknown or summary.depsUnknown", () => {
    const diff = lossyDiff()
    const { unknown: _unknown, ...dependencies } = diff.dependencies
    const { depsUnknown: _depsUnknown, ...summary } = diff.summary
    expect(diffSchemaViolations({ ...diff, dependencies, summary })).toEqual([])
  })

  it("without duplicateOf or summary.removedDuplicates", () => {
    const diff = duplicateDiff()
    const symbols = diff.symbols.map((change) => {
      if (change.status !== "removed") return change
      const { duplicateOf: _, ...older } = change
      return older
    })
    const { removedDuplicates: _removedDuplicates, ...summary } = diff.summary
    expect(diffSchemaViolations({ ...diff, symbols, summary })).toEqual([])
  })

  it("without notCompared", () => {
    const { notCompared: _, ...older } = lossyDiff()
    expect(diffSchemaViolations(older)).toEqual([])
  })

  it("without partlyRead", () => {
    const { partlyRead: _, ...older } = partlyReadDiff()
    expect(diffSchemaViolations(older)).toEqual([])
  })

  it("without moduleDirectives", () => {
    const { moduleDirectives: _, ...older } = directivesDiff()
    expect(diffSchemaViolations(older)).toEqual([])
  })

  it("without slices", () => {
    const { slices: _, ...older } = lossyDiff()
    expect(diffSchemaViolations(older)).toEqual([])
  })

  it("with a move that does not say whether it entered another Component", () => {
    const base = makeSymbol({ id: "ts:src/a.ts#f", name: "f", rules: guardedBody("id") })
    const head = makeSymbol({ ...base, id: "ts:src/a.ts#g", name: "g" })
    const diff = diffSymbols([base], [head])
    const { componentChanged, ...older } = soleChange(diff.symbols, "moved")
    expect(componentChanged).toBe(false)
    expect(diffSchemaViolations({ ...diff, symbols: [older] })).toEqual([])
  })

  it("naming the diff schema by the host it was served from before aburi.dev", () => {
    const older = {
      ...lossyDiff(),
      $schema: "https://aburi.kage1020.com/schema/aburi.diff.v1.json",
    }
    expect(diffSchemaViolations(older)).toEqual([])
  })
})

describe("the schema refuses a malformed diff", () => {
  const unknownEdge = (diff: DiffResult) => {
    const [edge] = diff.dependencies.unknown ?? []
    if (edge === undefined) throw new Error("the fixture lost no edge")
    return edge
  }

  it.each<[string, (diff: DiffResult) => unknown, string]>([
    [
      "a Slice id without the `slice:` prefix",
      (diff) => ({ ...diff, slices: [{ id: "ts:src/a.ts#A", members: ["ts:src/a.ts#A"] }] }),
      "/slices/0/id pattern",
    ],
    [
      "a Slice with no members",
      (diff) => ({ ...diff, slices: [{ id: "slice:ts:src/a.ts#A", members: [] }] }),
      "/slices/0/members minItems",
    ],
    [
      "a Slice member listed twice",
      (diff) => ({
        ...diff,
        slices: [{ id: "slice:ts:src/a.ts#A", members: ["ts:src/a.ts#A", "ts:src/a.ts#A"] }],
      }),
      "/slices/0/members uniqueItems",
    ],
    [
      "a Slice carrying an undeclared property",
      (diff) => ({
        ...diff,
        slices: [{ id: "slice:ts:src/a.ts#A", members: ["ts:src/a.ts#A"], confidence: "high" }],
      }),
      "/slices/0 additionalProperties",
    ],
    ["a diff without symbols", ({ symbols: _, ...rest }) => rest, "/ required"],
    [
      "a side naming an empty config",
      (diff) => ({ ...diff, base: { ...diff.base, config: "" } }),
      "/base/config minLength",
    ],
    [
      "an unknown Symbol with an empty lostPath",
      (diff) => ({ ...diff, symbols: [{ ...soleChange(diff.symbols, "unknown"), lostPath: "" }] }),
      "/symbols/0/lostPath minLength",
    ],
    [
      "an unknown Symbol that does not say which side lost the file",
      (diff) => {
        const { absentFrom: _, ...entry } = soleChange(diff.symbols, "unknown")
        return { ...diff, symbols: [entry] }
      },
      "/symbols/0 oneOf",
    ],
    [
      "an unknown edge with no lost files",
      (diff) => ({
        ...diff,
        dependencies: { ...diff.dependencies, unknown: [{ ...unknownEdge(diff), lostFiles: [] }] },
      }),
      "/dependencies/unknown/0/lostFiles minItems",
    ],
    [
      "a lost file carrying an undeclared property",
      (diff) => ({
        ...diff,
        dependencies: {
          ...diff.dependencies,
          unknown: [
            {
              ...unknownEdge(diff),
              lostFiles: [{ path: "src/gone.ts", reason: "over-size", detail: "big" }],
            },
          ],
        },
      }),
      "/dependencies/unknown/0/lostFiles/0 additionalProperties",
    ],
    [
      "a notCompared entry with only one side's reason",
      (diff) => ({ ...diff, notCompared: [{ path: "vendor/huge.ts", baseReason: "over-size" }] }),
      "/notCompared/0 required",
    ],
    [
      "a notCompared reason the IR could never have written",
      (diff) => ({
        ...diff,
        notCompared: [{ path: "vendor/huge.ts", baseReason: "over-size", headReason: "gave-up" }],
      }),
      "/notCompared/0/headReason enum",
    ],
    [
      "a notCompared entry carrying an undeclared property",
      (diff) => ({
        ...diff,
        notCompared: [
          {
            path: "vendor/huge.ts",
            baseReason: "over-size",
            headReason: "parse-timeout",
            detail: "3.2 MB",
          },
        ],
      }),
      "/notCompared/0 additionalProperties",
    ],
    [
      "a partlyRead entry that does not say how the head read the file",
      (diff) => ({
        ...diff,
        partlyRead: [{ path: "src/a.ts", base: { errorCount: 1, firstErrorLine: 3 } }],
      }),
      "/partlyRead/0 required",
    ],
    [
      "a partlyRead side with no error in it",
      (diff) => ({
        ...diff,
        partlyRead: [{ path: "src/a.ts", base: null, head: { errorCount: 0, firstErrorLine: 3 } }],
      }),
      "/partlyRead/0/head/errorCount minimum",
    ],
    [
      "a moduleDirectives entry that does not say what the module gained",
      (diff) => ({
        ...diff,
        moduleDirectives: [{ file: "src/a.ts", removed: ["use client"] }],
      }),
      "/moduleDirectives/0 required",
    ],
    [
      "a rename named twice for one logic change",
      (diff) => {
        const rename = { kind: "parameter", from: "list", to: "items" }
        return {
          ...diff,
          symbols: diff.symbols.map((change) =>
            change.status === "changed"
              ? { ...change, delta: { ...change.delta, logicRenames: [rename, rename] } }
              : change,
          ),
        }
      },
      "/symbols/0/delta/logicRenames uniqueItems",
    ],
    ["an empty matching", (diff) => ({ ...diff, matching: {} }), "/matching minProperties"],
    [
      "a matching setting the schema does not name",
      (diff) => ({ ...diff, matching: { nameSignatureThreshold: 0.7, lineFuzz: 3 } }),
      "/matching additionalProperties",
    ],
    [
      "a name-signature threshold above 1",
      (diff) => ({ ...diff, matching: { nameSignatureThreshold: 1.01 } }),
      "/matching/nameSignatureThreshold maximum",
    ],
    [
      "the IR schema's URL as the diff's $schema",
      (diff) => ({ ...diff, $schema: IR_SCHEMA_URL }),
      "/$schema enum",
    ],
    [
      "a later diff schema version as its $schema",
      (diff) => ({ ...diff, $schema: "https://aburi.dev/schema/aburi.diff.v2.json" }),
      "/$schema enum",
    ],
  ])("refuses %s", (_, malform, violation) => {
    expect(diffSchemaViolations(malform(lossyDiff()))).toContain(violation)
  })
})
