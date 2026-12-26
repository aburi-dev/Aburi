import {
  changed,
  component,
  dependency,
  emptySummary,
  headings,
  makeDiff,
  makeSymbol,
  moved,
  movedChanged,
  publicName,
  publicNamesChanged,
  sectionOf,
  sliceId,
  symbolAt,
  symbolId,
} from "@aburi/test-support"
import type {
  LogicRename,
  SymbolChange,
  SymbolDelta,
  SymbolDroppedToggled,
  SymbolId,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectDiff, projectDiffSummaryLine } from "../src"
import { namedSymbol, projectChanges, relocated } from "./fixtures"

const FIELD_RENAMED: LogicRename = {
  kind: "field",
  from: "Shelter.storedCats",
  to: "Shelter.cats",
}

describe("projectDiff — section order", () => {
  const movedOne = namedSymbol("movedOne")
  const movedTwo = namedSymbol("movedTwo")
  const toggled = namedSymbol("toggled")
  const everySection = makeDiff({
    symbols: [
      changed(namedSymbol("syntax"), { syntaxChanged: true }),
      changed(namedSymbol("renamed"), {
        logicChanged: true,
        syntaxChanged: true,
        logicRenames: [FIELD_RENAMED],
      }),
      changed(namedSymbol("unsure"), { confidenceChanged: true }, { confidence: "low" }),
      {
        status: "dropped-toggled",
        before: toggled,
        after: { ...toggled, dropped: true, dropReason: "pure DTO" },
        direction: "to-dropped",
      },
      moved(movedOne, relocated(movedOne, "src/elsewhere/movedOne.ts")),
      movedChanged(movedTwo, relocated(movedTwo, "src/elsewhere/movedTwo.ts")),
      {
        status: "unknown",
        symbol: namedSymbol("lost"),
        absentFrom: "head",
        reason: "over-size",
      },
      { status: "removed", symbol: namedSymbol("removed") },
      { status: "added", symbol: namedSymbol("added") },
      { status: "added", symbol: namedSymbol("fixture", { inTestFile: true }) },
      changed(namedSymbol("logic"), { logicChanged: true }),
      changed(namedSymbol("api"), { apiChanged: true }),
      changed(namedSymbol("helper", { visibility: "internal" }), { apiChanged: true }),
      changed(namedSymbol("shaped"), {
        shapeChanged: true,
        shape: { added: [{ name: "total", text: "total: number" }], removed: [], modified: [] },
      }),
      { status: "added", symbol: namedSymbol("generatedLoader", { inGeneratedFile: true }) },
    ],
    slices: [{ id: sliceId("slice:ts:src/api.ts#api"), members: [symbolId("ts:src/api.ts#api")] }],
    notCompared: [{ path: "vendor/huge.ts", baseReason: "over-size", headReason: "over-size" }],
    components: {
      added: [component({ id: "billing", name: "Billing" })],
      removed: [],
      changed: [
        publicNamesChanged("payments", { file: "src/index.ts", before: publicName("pay") }),
      ],
    },
    dependencies: { added: [dependency({ from: "billing", to: "payments" })], removed: [] },
  })

  it.each<[string, boolean, string[]]>([
    [
      "each opening with its emoji",
      true,
      [
        "## 📋 Overview",
        "## ⚠ API changes",
        "## 📤 Package exports",
        "## 🔧 Logic changes",
        "## 🧬 Type changes",
        "## 🔩 Internal API changes",
        "## 🧵 Slice View",
        "## ➕ Added",
        "## ➖ Removed",
        "## ❔ Unknown",
        "## 🚫 Not compared",
        "## 🔀 Moved + Changed",
        "## 🔀 Moved",
        "## 🧱 Component changes",
        "## 🔗 Dependency changes",
        "## 💧 Dropped changes",
        "## 🎚 Confidence changes",
        "## 🏷 Rename-only changes",
        "## 🎨 Syntax-only changes",
        "## 🧪 Test files",
        "## ⚙ Generated files",
      ],
    ],
    [
      "in words alone when emoji are off",
      false,
      [
        "## Overview",
        "## API changes",
        "## Package exports",
        "## Logic changes",
        "## Type changes",
        "## Internal API changes",
        "## Slice View",
        "## Added",
        "## Removed",
        "## Unknown",
        "## Not compared",
        "## Moved + Changed",
        "## Moved",
        "## Component changes",
        "## Dependency changes",
        "## Dropped changes",
        "## Confidence changes",
        "## Rename-only changes",
        "## Syntax-only changes",
        "## Test files",
        "## Generated files",
      ],
    ],
  ])("writes every section in importance order, %s", (_, emoji, expected) => {
    const exporting = symbolAt("src/helper.ts", "run", 1)
    const head = { symbols: [exporting], dependencies: [] }
    expect(headings(projectDiff(everySection, { emoji, head }))).toEqual(expected)
  })

  it("writes no section for a diff with nothing in it", () => {
    expect(headings(projectDiff(makeDiff()))).toEqual([])
  })
})

describe("projectDiff — which section a changed Symbol lands in", () => {
  const SECTIONS = {
    api: "## ⚠ API changes",
    logic: "## 🔧 Logic changes",
    shape: "## 🧬 Type changes",
    confidence: "## 🎚 Confidence changes",
    renamed: "## 🏷 Rename-only changes",
    syntax: "## 🎨 Syntax-only changes",
  } as const
  const renamedLogic = { logicChanged: true, logicRenames: [FIELD_RENAMED] }

  it.each<[string, Partial<SymbolDelta>, keyof typeof SECTIONS | null]>([
    ["api+logic", { apiChanged: true, logicChanged: true }, "api"],
    ["api+syntax", { apiChanged: true, syntaxChanged: true }, "api"],
    ["logic+syntax", { logicChanged: true, syntaxChanged: true }, "logic"],
    ["api+logic+syntax", { apiChanged: true, logicChanged: true, syntaxChanged: true }, "api"],
    ["api+confidence", { apiChanged: true, confidenceChanged: true }, "api"],
    ["logic+confidence", { logicChanged: true, confidenceChanged: true }, "logic"],
    ["confidence+syntax", { confidenceChanged: true, syntaxChanged: true }, "confidence"],
    ["confidence alone", { confidenceChanged: true }, "confidence"],
    [
      "syntax, confidence written false",
      { syntaxChanged: true, confidenceChanged: false },
      "syntax",
    ],
    // An older document has no key at all; only an explicit `true` may route on it.
    ["syntax, confidence key absent", { syntaxChanged: true }, "syntax"],
    [
      "logic a rename accounts for, and syntax",
      { ...renamedLogic, syntaxChanged: true },
      "renamed",
    ],
    ["api, and logic a rename accounts for", { ...renamedLogic, apiChanged: true }, "api"],
    [
      "confidence, and logic a rename accounts for",
      { ...renamedLogic, confidenceChanged: true },
      "confidence",
    ],
    ["logic no rename accounts for", { logicChanged: true, logicRenames: [] }, "logic"],
    ["logic+members", { logicChanged: true, shapeChanged: true }, "logic"],
    ["members+confidence", { shapeChanged: true, confidenceChanged: true }, "shape"],
    ["members, and logic a rename accounts for", { ...renamedLogic, shapeChanged: true }, "shape"],
    // Every axis false should be `unchanged` upstream; if it slips through, no section may fire.
    ["no axis", {}, null],
  ])("routes %s to exactly one section", (_, flags, expected) => {
    const md = projectChanges([changed(namedSymbol("Foo"), flags)])
    expect(headings(md)).toEqual(expected === null ? [] : [SECTIONS[expected]])
  })
})

describe("projectDiff — folded sections", () => {
  const toggle = (name: string, direction: SymbolDroppedToggled["direction"]) => {
    const kept = makeSymbol({ id: `ts:src/a.ts#${name}`, name })
    const dropped = { ...kept, dropped: true, dropReason: "pure DTO" }
    return {
      status: "dropped-toggled" as const,
      before: direction === "to-dropped" ? kept : dropped,
      after: direction === "to-dropped" ? dropped : kept,
      direction,
    }
  }
  const movedFromOld = (name: string) =>
    moved(
      makeSymbol({ id: `ts:src/old.ts#${name}`, name }),
      makeSymbol({ id: `ts:src/new.ts#${name}`, name }),
    )
  const changes: SymbolChange[] = [
    movedFromOld("MovedB"),
    movedFromOld("MovedA"),
    toggle("C", "to-kept"),
    toggle("B", "to-dropped"),
    toggle("A", "to-dropped"),
    changed(makeSymbol({ id: "ts:src/a.ts#SyntaxB", name: "SyntaxB" }), { syntaxChanged: true }),
    changed(makeSymbol({ id: "ts:src/a.ts#SyntaxA", name: "SyntaxA" }), { syntaxChanged: true }),
  ]
  const md = projectChanges(changes)

  it("folds the moves, one row for the Symbols that took the same route", () => {
    expect(sectionOf(md, "## 🔀 Moved")).toEqual([
      "## 🔀 Moved",
      "",
      "<details>",
      "<summary>2 moved (no semantic change)</summary>",
      "",
      "- `MovedA`, `MovedB`: from `src/old.ts` to `src/new.ts` (`git-rename`)",
      "",
      "</details>",
      "",
    ])
  })

  it("keeps the moves into another Component out of the fold, under the two Components", () => {
    const between = (name: string, before: string | null, after: string | null) => {
      const move = movedFromOld(name)
      return {
        ...move,
        before: makeSymbol({ ...move.before, component: before }),
        after: makeSymbol({ ...move.after, component: after }),
        componentChanged: before !== after,
      }
    }
    const taxes = [between("TaxA", "billing", "pricing"), between("TaxB", "billing", "pricing")]
    const orphan = between("Orphan", null, "pricing")
    const stayed = between("Stayed", "billing", "billing")

    expect(sectionOf(projectChanges([...taxes, orphan, stayed]), "## 🔀 Moved")).toEqual([
      "## 🔀 Moved",
      "",
      "**From no Component to Component `pricing`**",
      "",
      "- `Orphan`: from `src/old.ts` to `src/new.ts` (`git-rename`)",
      "",
      "**From Component `billing` to Component `pricing`**",
      "",
      "- `TaxA`, `TaxB`: from `src/old.ts` to `src/new.ts` (`git-rename`)",
      "",
      "<details>",
      "<summary>1 moved (no semantic change)</summary>",
      "",
      "- `Stayed`: from `src/old.ts` to `src/new.ts` (`git-rename`)",
      "",
      "</details>",
      "",
    ])
    expect(sectionOf(projectChanges(taxes), "## 🔀 Moved")).not.toContain("<details>")
  })

  it("keeps a row of its own for a move along another route, and for a rename", () => {
    const renamed = moved(
      makeSymbol({ id: "ts:src/old.ts#Before", name: "Before" }),
      makeSymbol({ id: "ts:src/new.ts#After", name: "After" }),
      "logic-fingerprint",
    )
    const elsewhere = moved(
      makeSymbol({ id: "ts:src/old.ts#Gone", name: "Gone" }),
      makeSymbol({ id: "ts:src/far.ts#Gone", name: "Gone" }),
    )
    const section = sectionOf(
      projectChanges([movedFromOld("MovedA"), renamed, elsewhere, movedFromOld("MovedB")]),
      "## 🔀 Moved",
    )
    expect(section.filter((line) => line.startsWith("- "))).toEqual([
      "- `Gone`: from `src/old.ts` to `src/far.ts` (`git-rename`)",
      "- from `Before` in `src/old.ts` to `After` in `src/new.ts` (`logic-fingerprint`)",
      "- `MovedA`, `MovedB`: from `src/old.ts` to `src/new.ts` (`git-rename`)",
    ])
  })

  it("folds the dropped toggles by direction, counting entries rather than rows", () => {
    expect(sectionOf(md, "## 💧 Dropped changes")).toEqual([
      "## 💧 Dropped changes",
      "",
      "<details>",
      "<summary>3 entries</summary>",
      "",
      "**2 to-dropped**",
      "- `ts:src/a.ts#A` — `pure DTO`",
      "- `ts:src/a.ts#B` — `pure DTO`",
      "",
      "**1 to-kept**",
      "- `ts:src/a.ts#C`",
      "",
      "</details>",
      "",
    ])
  })

  it("folds the syntax-only changes, one location each", () => {
    expect(sectionOf(md, "## 🎨 Syntax-only changes").slice(0, 7)).toEqual([
      "## 🎨 Syntax-only changes",
      "",
      "<details>",
      "<summary>2 symbols (edited outside the API, rules, effects and middleware)</summary>",
      "",
      "- `SyntaxA` (`src/a.ts:1`)",
      "- `SyntaxB` (`src/a.ts:1`)",
    ])
  })

  it("folds the rename-only changes, with the renames that account for each", () => {
    const renamed = (name: string, logicRenames: LogicRename[]) =>
      changed(makeSymbol({ id: `ts:src/a.ts#${name}`, name }), {
        logicChanged: true,
        syntaxChanged: true,
        logicRenames,
      })
    const md = projectChanges([
      renamed("Shelter.release", [
        FIELD_RENAMED,
        { kind: "symbol", from: "countAll", to: "countCats" },
      ]),
      renamed("Shelter.adopt", [{ kind: "parameter", from: "name", to: "cat" }]),
    ])
    expect(sectionOf(md, "## 🏷 Rename-only changes")).toEqual([
      "## 🏷 Rename-only changes",
      "",
      "<details>",
      "<summary>2 symbols (logic changed only by a rename)</summary>",
      "",
      "- `Shelter.adopt` (`src/a.ts:1`): parameter `name` → `cat`",
      "- `Shelter.release` (`src/a.ts:1`): field `Shelter.storedCats` → `Shelter.cats`, `countAll` → `countCats`",
      "",
      "</details>",
      "",
    ])
  })

  it.each<[string, SymbolChange, string]>([
    ["## 🔀 Moved", movedFromOld("MovedA"), "1 moved (no semantic change)"],
    ["## 💧 Dropped changes", toggle("A", "to-dropped"), "1 entry"],
    [
      "## 🎨 Syntax-only changes",
      changed(makeSymbol({ id: "ts:src/a.ts#SyntaxA", name: "SyntaxA" }), { syntaxChanged: true }),
      "1 symbol (edited outside the API, rules, effects and middleware)",
    ],
  ])("counts a single entry of %s in the singular", (heading, change, summary) => {
    expect(sectionOf(projectChanges([change]), heading)).toContain(`<summary>${summary}</summary>`)
  })

  it.each<[string, Partial<SymbolDelta>, string]>([
    ["its API", { apiChanged: true }, "## ⚠ API changes"],
    ["its logic", { logicChanged: true }, "## 🔧 Logic changes"],
    ["only its syntax", { syntaxChanged: true }, "## 🔀 Moved + Changed"],
  ])(
    "writes a moved Symbol that changed %s as one full entry outside any fold",
    (_, delta, heading) => {
      const before = makeSymbol({ id: "ts:src/old.ts#Foo", name: "Foo" })
      const after = makeSymbol({ id: "ts:src/new.ts#Foo", name: "Foo" })
      const md = projectChanges([movedChanged(before, after, delta)])
      expect(md.split("### `Foo`")).toHaveLength(2)
      const section = sectionOf(md, heading)
      expect(section).toContain("### `Foo` *(function)*")
      expect(section).toContain("```diff")
      expect(section).not.toContain("<details>")
    },
  )

  it.each<[string, boolean, string, string, string]>([
    ["", true, "## 🔀 Moved + Changed", "🔧 Logic changes", "⚠ API changes"],
    [
      ", by their names alone when emoji are off",
      false,
      "## Moved + Changed",
      "Logic changes",
      "API changes",
    ],
  ])(
    "names under Moved + Changed the moved Symbols another section writes in full, after its own%s",
    (_, emoji, heading, logic, api) => {
      const md = projectChanges(
        [
          movedChanged(symbolAt("src/old.ts", "Foo", 5), symbolAt("src/new.ts", "Foo", 5), {
            apiChanged: true,
          }),
          movedChanged(symbolAt("src/a.ts", "bar", 3), symbolAt("src/a.ts", "baz", 9), {
            logicChanged: true,
          }),
          movedChanged(symbolAt("src/a.ts", "qux", 1), symbolAt("src/b.ts", "qux", 2), {
            syntaxChanged: true,
          }),
        ],
        { emoji },
      )
      expect(sectionOf(md, heading).slice(2)).toEqual([
        "### `qux` *(function)*",
        "**File**: `src/b.ts:2`",
        "**Moved**: from `src/a.ts` to `src/b.ts` (`git-rename`)",
        "",
        "```diff",
        "  syntax fingerprint changed; no field-level detail was recorded",
        "```",
        "",
        "_Also moved, with the entry in the section named:_",
        "",
        `- \`baz\` *(function)* — \`src/a.ts:9\` (from \`bar\` at base L3) · ${logic}`,
        `- \`Foo\` *(function)* — \`src/new.ts:5\` (from \`src/old.ts\`) · ${api}`,
        "",
      ])
    },
  )
})

function definedConfig(config: string | undefined): { config?: string } {
  return config === undefined ? {} : { config }
}

describe("projectDiff — Summary lines", () => {
  const summary = {
    ...emptySummary(),
    added: 5,
    removed: 3,
    changed: 12,
    moved: 2,
    movedChanged: 1,
  }

  it("writes the CLI's one-line summary as `+A -R ~C ↔M ⤴MC`", () => {
    expect(projectDiffSummaryLine(makeDiff({ summary }))).toBe("+5 -3 ~12 ↔2 ⤴1")
  })

  it("writes the document's Summary line with every count named", () => {
    expect(projectDiff(makeDiff({ summary }))).toContain(
      "**Summary**: +5 added · -3 removed · ~12 changed · 2 moved · 1 moved+changed\n",
    )
  })

  it.each([
    [1, "· -3 removed (1 duplicate) ·"],
    [2, "· -3 removed (2 duplicates) ·"],
  ])(
    "says how many of the removals were duplicates, in the document's Summary line alone: %i",
    (removedDuplicates, written) => {
      const diff = makeDiff({ summary: { ...summary, removedDuplicates } })
      expect(projectDiff(diff)).toContain(written)
      expect(projectDiffSummaryLine(diff)).toBe("+5 -3 ~12 ↔2 ⤴1")
    },
  )

  it.each([0, undefined])("names no duplicates when the count is %s", (removedDuplicates) => {
    const diff = makeDiff({
      summary: { ...summary, ...(removedDuplicates === undefined ? {} : { removedDuplicates }) },
    })
    expect(projectDiff(diff)).toContain("· -3 removed · ")
  })

  it.each<[string, { base?: string; head?: string }, string[]]>([
    [
      "names the config each side was scanned with",
      { base: "main:aburi.json", head: "aburi.json" },
      [
        "> ℹ **The two sides were scanned with different configs**: the base with `main:aburi.json`, the head with `aburi.json`. A change below may come from the config rather than the code.",
        "",
      ],
    ],
    [
      "says a side had no config file",
      { base: "configs/base.json" },
      [
        "> ℹ **The two sides were scanned with different configs**: the base with `configs/base.json`, the head with no config file. A change below may come from the config rather than the code.",
        "",
      ],
    ],
    ["says nothing of configs when neither side records one", {}, []],
  ])("under the Summary line, %s", (_, configs, note) => {
    const md = projectDiff(
      makeDiff({
        base: { ref: "main", irSchema: "aburi.ir.v1.json", ...definedConfig(configs.base) },
        head: { ref: "HEAD", irSchema: "aburi.ir.v1.json", ...definedConfig(configs.head) },
      }),
    )
    const lines = md.split("\n")
    const summaryAt = lines.findIndex((line) => line.startsWith("**Summary**"))
    expect(lines.slice(summaryAt + 2, summaryAt + 2 + note.length)).toEqual(note)
    expect(md.includes("different configs")).toBe(note.length > 0)
  })

  it("puts the configs' note ahead of the filter's", () => {
    const md = projectDiff(
      makeDiff({
        base: { ref: "main", irSchema: "aburi.ir.v1.json", config: "main:aburi.json" },
        head: { ref: "HEAD", irSchema: "aburi.ir.v1.json", config: "aburi.json" },
        symbols: [
          { status: "added", symbol: namedSymbol("added") },
          { status: "removed", symbol: namedSymbol("removed") },
        ],
      }),
      { statuses: ["added"] },
    )

    const notes = md.split("\n").filter((line) => line.startsWith("> ℹ"))
    expect(notes).toEqual([
      expect.stringContaining("**The two sides were scanned with different configs**"),
      "> ℹ **Only `added` changes are listed.** 1 other Symbol change is left out of this report; the Summary counts it.",
    ])
  })

  it("qualifies both with the unknown count, so the counts beside it are not read as complete", () => {
    const diff = makeDiff({ summary: { ...summary, unknown: 4 } })
    expect(projectDiffSummaryLine(diff)).toBe("+5 -3 ~12 ↔2 ⤴1 · ?4 unknown")
    expect(projectDiff(diff)).toContain("1 moved+changed · ?4 unknown\n")
  })

  it("leaves both alone when nothing is unknown, or the diff predates the counter", () => {
    for (const diff of [makeDiff({ summary: { ...summary, unknown: 0 } }), makeDiff({ summary })]) {
      expect(projectDiffSummaryLine(diff)).not.toContain("unknown")
      expect(projectDiff(diff)).not.toContain("unknown")
    }
  })
})

describe("projectDiff — a removed duplicate of a head Symbol", () => {
  const removedSection = (duplicateOf: SymbolId | null) =>
    sectionOf(
      projectDiff(
        makeDiff({
          symbols: [{ status: "removed", symbol: namedSymbol("makeEmptyIR"), duplicateOf }],
        }),
      ),
      "## ➖ Removed",
    )

  it("names the head Symbol it duplicated, under its file", () => {
    const lines = removedSection(symbolId("ts:src/fixtures.ts#emptyIR"))
    const file = lines.indexOf("**File**: `src/makeEmptyIR.ts:1` (base)")
    expect(lines[file + 1]).toBe(
      "**Duplicate of**: `ts:src/fixtures.ts#emptyIR`, which holds the same body",
    )
  })

  it("says nothing of a duplicate for a removal no head Symbol carries", () => {
    expect(removedSection(null).join("\n")).not.toContain("Duplicate of")
  })
})
