import {
  call,
  callDependency,
  changed,
  makeDiff,
  movedChanged,
  sectionOf,
  symbolAt,
} from "@aburi/test-support"
import type {
  ChangedLine,
  ChangedSource,
  ChangedSourceOf,
  LogicRename,
  SymbolChange,
  SymbolDelta,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectDiffAnnotations } from "../src"
import { none, projectChanges, relocated } from "./fixtures"
import { diffBlockOf } from "./markdown"

const HEADING = "## 📝 Other code changes"
const LEAD_IN = "_Code edited outside the API, rules, effects and middleware._"

const callsDelta = (lists: { removed?: string[]; added?: string[]; modified?: string[] }) => {
  const callsTo = (targets: string[] = []) => targets.map((target) => call({ target, line: 3 }))
  return {
    calls: {
      removed: callsTo(lists.removed),
      added: callsTo(lists.added),
      modified: callsTo(lists.modified),
    },
  }
}
const edited = (name: string, delta: Partial<SymbolDelta> = {}) =>
  changed(symbolAt(`src/${name}.ts`, name, 1), { syntaxChanged: true, ...delta })

const linesOf = (revision: ChangedLine["revision"], ...texts: string[]): ChangedLine[] =>
  texts.map((text, index) => ({ revision, line: index + 2, text: `  ${text}` }))
const source = (...lines: ChangedLine[]): ChangedSource => ({ lines, membersOnly: false })
/** What the texts say of each Symbol named, and nothing of the others. */
const texts =
  (sources: Readonly<Record<string, ChangedSource>>): ChangedSourceOf =>
  ({ after }) =>
    sources[after.name] ?? null

describe("projectDiff — Other code changes", () => {
  it("keeps a Symbol that lost a call outside the fold, with who reaches it", () => {
    const page = symbolAt("src/page.ts", "page", 1)
    const remove = edited("remove", callsDelta({ removed: ["requireUser"] }))
    const md = projectChanges([remove, edited("format")], {
      head: { symbols: [page, remove.after], dependencies: [callDependency(page, remove.after)] },
      changedSource: texts({ format: source(...linesOf("base", "a"), ...linesOf("head", "b")) }),
    })
    expect(sectionOf(md, HEADING)).toEqual([
      HEADING,
      "",
      LEAD_IN,
      "",
      "### `remove` *(function)*",
      "**File**: `src/remove.ts:1`",
      "**Callers**: 1 in 1 file",
      "**Entry points**: `page`",
      "",
      "```diff",
      "- calls      requireUser  # unresolved",
      "```",
      "",
      "<details>",
      "<summary>1 symbol whose calls stayed the same</summary>",
      "",
      "### `format` *(function)*",
      "**File**: `src/format.ts:1`",
      "",
      "```diff",
      "- source     a  base L2",
      "+ source     b  L2",
      "```",
      "",
      "</details>",
      "",
    ])
  })

  it.each<[string, Parameters<typeof callsDelta>[0]]>([
    ["gained a call", { added: ["audit"] }],
    ["calls the same name in another Symbol", { modified: ["audit"] }],
  ])("keeps a Symbol that %s outside the fold", (_, calls) => {
    const section = sectionOf(projectChanges([edited("save", callsDelta(calls))]), HEADING)
    expect(section).toContain("### `save` *(function)*")
    expect(section).not.toContain("<details>")
  })

  it("lists by name what it cannot say more of, telling an owner whose members changed", () => {
    const section = sectionOf(
      projectChanges([edited("Repo"), edited("format")], {
        changedSource: texts({ Repo: { lines: [], membersOnly: true } }),
      }),
      HEADING,
    )
    expect(section.filter((line) => line.startsWith("- "))).toEqual([
      "- `Repo` *(function)* — `src/Repo.ts:1` (only members listed on their own changed)",
      "- `format` *(function)* — `src/format.ts:1`",
    ])
  })

  it("names a moved Symbol, whose entry is under Moved + Changed", () => {
    const before = symbolAt("src/old.ts", "load", 1)
    const pair = movedChanged(before, relocated(before, "src/new.ts"), {
      syntaxChanged: true,
      ...callsDelta({ removed: ["requireUser"] }),
    })
    const md = projectChanges([pair])
    expect(diffBlockOf(md, "### `load` *(function)*")).toEqual([
      "- calls      requireUser  # unresolved",
    ])
    expect(sectionOf(md, HEADING).slice(2)).toEqual([
      LEAD_IN,
      "",
      "_Also moved, with the entry in the section named:_",
      "",
      "- `load` *(function)* — `src/new.ts:1` (from `src/old.ts`) · 🔀 Moved + Changed",
      "",
    ])
  })

  it("gives a Symbol whose calls changed a row of the Overview, and no other", () => {
    const md = projectChanges([
      edited("remove", callsDelta({ removed: ["requireUser"] })),
      edited("save", callsDelta({ added: ["audit", "notify"] })),
      edited("load", callsDelta({ removed: ["trace"] })),
      edited("format"),
    ])
    expect(sectionOf(md, "## 📋 Overview").filter((line) => line.startsWith("| 📝"))).toEqual([
      "| 📝 | `load` | `src/load.ts:1` |  |  | −1 |",
      "| 📝 | `remove` | `src/remove.ts:1` |  |  | −1 |",
      "| 📝 | `save` | `src/save.ts:1` |  |  | +2 |",
    ])
  })
})

describe("projectDiff — a change whose logic changed by renames alone", () => {
  const parameter: LogicRename = { kind: "parameter", from: "orderId", to: "id" }
  const field: LogicRename = { kind: "field", from: "Shelter.storedCats", to: "Shelter.cats" }
  const renamed = (rename: LogicRename, calls: Parameters<typeof callsDelta>[0]) =>
    edited("remove", { logicChanged: true, logicRenames: [rename], ...callsDelta(calls) })

  it.each<[string, LogicRename, Parameters<typeof callsDelta>[0]]>([
    ["lost a call", parameter, { removed: ["requireUser"] }],
    ["gained a call", parameter, { added: ["audit"] }],
    [
      "lost one beside those the rename rewrote",
      field,
      { removed: ["requireUser", "this.storedCats.push"], added: ["this.cats.push"] },
    ],
    ["calls the same name in another Symbol", parameter, { modified: ["audit"] }],
  ])("is written out, with the renames, where it %s", (_, rename, calls) => {
    const md = projectChanges([renamed(rename, calls)])
    expect(md).not.toContain("## 🏷 Rename-only changes")
    const section = sectionOf(md, HEADING)
    expect(section).not.toContain("<details>")
    expect(section).toContain(
      `**Logic changed only by renames**: ${rename.kind} \`${rename.from}\` → \`${rename.to}\``,
    )
  })

  it.each<[string, LogicRename, Parameters<typeof callsDelta>[0]]>([
    ["calls stayed the same", parameter, {}],
    [
      "calls differ by the rename alone",
      field,
      {
        removed: ["this.storedCats.push", "this.storedCats?.at"],
        added: ["this.cats?.at", "this.cats.push"],
      },
    ],
  ])("stays among the Rename-only changes where its %s", (_, rename, calls) => {
    const md = projectChanges([renamed(rename, calls)])
    expect(md).toContain("## 🏷 Rename-only changes")
    expect(md).not.toContain(HEADING)
  })
})

describe("the source lines of an entry", () => {
  const blockOf = (change: SymbolChange, says: ChangedSource) =>
    diffBlockOf(projectChanges([change], { changedSource: () => says }))
  const numbered = (word: string, count: number) =>
    Array.from({ length: count }, (_, i) => `${word}${i + 1}`)

  it("follow the calls that changed", () => {
    expect(
      blockOf(
        edited("remove", callsDelta({ removed: ["requireUser"] })),
        source(...linesOf("base", "await requireUser()")),
      ),
    ).toEqual([
      "- calls      requireUser  # unresolved",
      "- source     await requireUser()  base L2",
    ])
  })

  it.each<[string, number, number, number, number, string]>([
    ["a long removal leaves room for what came", 40, 3, 9, 3, "and 31 more changed lines"],
    ["a long addition leaves room for what went", 1, 40, 1, 11, "and 29 more changed lines"],
    ["two long sides share the room", 40, 40, 6, 6, "and 68 more changed lines"],
    ["one line over is told in the singular", 7, 6, 6, 6, "and 1 more changed line"],
  ])("are cut at twelve: %s", (_, base, head, shownBase, shownHead, rest) => {
    const block = blockOf(
      edited("sync"),
      source(
        ...linesOf("base", ...numbered("was", base)),
        ...linesOf("head", ...numbered("now", head)),
      ),
    )
    expect(block.filter((line) => line.startsWith("- source"))).toHaveLength(shownBase)
    expect(block.filter((line) => line.startsWith("+ source"))).toHaveLength(shownHead)
    expect(block.at(-1)).toBe(`  ${rest}`)
  })

  it("are cut short where one runs on", () => {
    const [line] = blockOf(edited("sync"), source(...linesOf("base", "x".repeat(500))))
    expect(line).toBe(`- source     ${"x".repeat(200)}...  base L2`)
  })

  it.each<[string, Partial<SymbolDelta>, boolean]>([
    [
      "leave out an edit its rules already tell",
      {
        logicChanged: true,
        rules: { ...none(), added: [{ type: "throw", what: "Error", line: 3 }] },
      },
      false,
    ],
    [
      "tell an edit nothing extracted explains",
      { apiChanged: true, exportedAs: { ...none(), added: ["Default"] } },
      true,
    ],
  ])("%s", (_, delta, told) => {
    const block = blockOf(edited("sync", delta), source(...linesOf("head", "retry()")))
    expect(block.includes("+ source     retry()  L2")).toBe(told)
  })

  it("are written in an annotation as the entry writes them", () => {
    const change = edited("sync", { apiChanged: true })
    const { annotations } = projectDiffAnnotations(makeDiff({ symbols: [change] }), {
      changedSource: () => source(...linesOf("head", "retry()")),
    })
    expect(annotations.map(({ lines }) => lines)).toEqual([
      expect.arrayContaining(["+ source     retry()  L2"]),
    ])
  })
})
