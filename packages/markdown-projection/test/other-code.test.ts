import {
  added,
  call,
  callDependency,
  changed,
  decorator,
  headings,
  makeDiff,
  movedChanged,
  rule,
  sectionOf,
  symbolAt,
} from "@aburi/test-support"
import type {
  Call,
  ChangedLine,
  ChangedSource,
  ChangedSourceOf,
  Symbol as IRSymbol,
  LogicRename,
  SymbolChange,
  SymbolDelta,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectDiffAnnotations, projectSymbolChanges } from "../src"
import { none, projectChanges, relocated } from "./fixtures"
import { diffBlockOf, noteOf } from "./markdown"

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
      "<summary>1 symbol that makes the same calls</summary>",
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
  const renamed = (rename: LogicRename, calls: Parameters<typeof callsDelta>[0]) =>
    edited("remove", { logicChanged: true, logicRenames: [rename], ...callsDelta(calls) })

  it.each<[string, Parameters<typeof callsDelta>[0]]>([
    ["lost a call", { removed: ["requireUser"] }],
    ["gained a call", { added: ["audit"] }],
    ["calls the same name in another Symbol", { modified: ["audit"] }],
  ])("is written out, with the renames, where it %s", (_, calls) => {
    const md = projectChanges([renamed(parameter, calls)])
    expect(md).not.toContain("## 🏷 Rename-only changes")
    const section = sectionOf(md, HEADING)
    expect(section).not.toContain("<details>")
    expect(section).toContain("**Logic changed only by renames**: parameter `orderId` → `id`")
  })

  it("shows what else was edited, its rule lines telling the rename alone", () => {
    const guard = (condition: string) => rule({ type: "guard", condition, line: 2 })
    const change = edited("remove", {
      logicChanged: true,
      logicRenames: [parameter],
      rules: { ...none(), modified: [guard("!id")], modifiedFrom: [guard("!orderId")] },
      ...callsDelta({ removed: ["requireUser"] }),
    })
    const md = projectChanges([change], {
      changedSource: () => source(...linesOf("head", "deleteMany({})")),
    })
    expect(diffBlockOf(md, "### `remove` *(function)*")).toEqual([
      "- guard      !orderId  base L2",
      "+ guard      !id  L2",
      "- calls      requireUser  # unresolved",
      "+ source     deleteMany({})  L2",
    ])
  })

  const BY_RENAMES = ["## 🏷 Rename-only changes", "renames only"] as const
  it.each<[string, ChangedSource | null, string, string]>([
    [
      "shows another edit",
      source(...linesOf("head", "deleteMany({})")),
      HEADING,
      "other code changed; logic only by renames",
    ],
    ["shows none", source(), ...BY_RENAMES],
    ["is not at hand", null, ...BY_RENAMES],
  ])(
    "is filed by its source where it makes the same calls: one that %s",
    (_, says, heading, words) => {
      const change = renamed(parameter, {})
      const changedSource: ChangedSourceOf = () => says
      expect(headings(projectChanges([change], { changedSource }))).toEqual([heading])
      expect(projectSymbolChanges([change], changedSource)[0]?.summary).toBe(words)
    },
  )
})

describe("projectDiff — a class whose decorated member came or went", () => {
  const spanning = (
    name: string,
    start: number,
    end: number,
    overrides: Partial<IRSymbol> = {},
  ) => {
    const symbol = symbolAt("src/invoices.ts", name, start, overrides)
    return { ...symbol, source: { ...symbol.source, endLine: end } }
  }
  const controller = spanning("Invoices", 1, 20, { kind: "class" })
  const voided = spanning("Invoices.void", 9, 11, {
    kind: "method",
    decorators: [decorator({ name: "Post", line: 8 }), decorator({ name: "Auth", line: 7 })],
  })
  const callAt = (target: string, line: number) => call({ target, line, resolved: null })
  const gaining = (...calls: Call[]) =>
    changed(controller, { syntaxChanged: true, calls: { ...none(), added: calls } })
  const membersCalls = [callAt("Auth", 7), callAt("Post", 8), callAt("Param", 9)]
  const membersOnly: ChangedSourceOf = () => ({ lines: [], membersOnly: true })

  it("leaves the calls of the member's decorators to the member's entry", () => {
    const md = projectChanges([gaining(...membersCalls), added(voided)], {
      changedSource: membersOnly,
    })
    expect(sectionOf(md, HEADING)).toEqual([
      HEADING,
      "",
      LEAD_IN,
      "",
      "<details>",
      "<summary>1 symbol that makes the same calls</summary>",
      "",
      "- `Invoices` *(class)* — `src/invoices.ts:1` (only members listed on their own changed)",
      "",
      "</details>",
      "",
    ])
  })

  it("keeps a call the class gained of its own", () => {
    const md = projectChanges([gaining(...membersCalls, callAt("audit", 5)), added(voided)])
    expect(diffBlockOf(md, "### `Invoices` *(class)*")).toEqual([
      "+ calls      audit  # unresolved",
    ])
  })
})

describe("projectDiff — Other code changes under the size cap", () => {
  const argumentEdits = Array.from({ length: 40 }, (_, i) => edited(`edit${10 + i}`))
  const guardLost = edited("remove", callsDelta({ removed: ["requireUser"] }))
  const load = symbolAt("src/old.ts", "load", 1)
  const movedPair = movedChanged(load, relocated(load, "src/new.ts"), { syntaxChanged: true })
  const says = source(...linesOf("base", "x".repeat(150)), ...linesOf("head", "y".repeat(150)))
  const capped = (maxBytes: number) =>
    projectChanges([...argumentEdits, guardLost, movedPair], {
      maxBytes,
      changedSource: ({ after }) => (after.name.startsWith("edit") ? says : null),
    })
  /** The section under the largest cap that gives it a form `isForm` accepts. */
  const firstCapped = (isForm: (section: readonly string[]) => boolean) => {
    for (let maxBytes = 5_000; ; maxBytes -= 20) {
      const section = sectionOf(capped(maxBytes), HEADING)
      if (isForm(section)) return section
    }
  }
  const nameOf = (i: number) => `- \`edit${10 + i}\` *(function)* — \`src/edit${10 + i}.ts:1\``
  const names = (count: number) => Array.from({ length: count }, (_, i) => nameOf(i))
  const openRows = [
    "- `remove` *(function)* — `src/remove.ts:1` · no longer calls `requireUser`",
    "- `load` *(function)* — `src/new.ts:1` (from `src/old.ts`) · 🔀 Moved + Changed",
  ]
  const folded = (rows: string[]) => [
    "<details>",
    "<summary>40 symbols that make the same calls</summary>",
    "",
    ...rows,
    "",
    "</details>",
    "",
  ]
  const NAMES_ONLY = "_Names and locations only: the full entries did not fit within the size cap._"

  it("first shortens what the fold holds", () => {
    const md = capped(6_000)
    expect(noteOf(md)).toContain("**1 section lists names only in the fold**")
    const section = sectionOf(md, HEADING)
    expect(section).toContain("- calls      requireUser  # unresolved")
    expect(section.slice(-46)).toEqual(folded([NAMES_ONLY, "", ...names(40)]).slice(-46))
  })

  it("then names the symbols whose calls changed outside the fold, with the calls", () => {
    const section = firstCapped((lines) => !lines.includes("### `remove` *(function)*"))
    expect(section).toEqual([HEADING, "", NAMES_ONLY, "", ...openRows, "", ...folded(names(40))])
  })

  it("cuts the names in the fold before the ones outside it", () => {
    const lastRowOf = (section: readonly string[]) =>
      section.filter((line) => line.startsWith("- ")).at(-1)

    const inFold = firstCapped((lines) => !lines.includes(nameOf(39)))
    expect(inFold).toEqual(expect.arrayContaining([...openRows, "<details>"]))
    expect(lastRowOf(inFold)).toMatch(/^- … and \d+ more$/)

    const outside = firstCapped((lines) => !lines.includes("<details>"))
    expect(outside).toContain(openRows[0])
    expect(lastRowOf(outside)).toMatch(/^- … and \d+ more$/)
  })

  it.each<[string, Parameters<typeof callsDelta>[0], string]>([
    [
      "gained and lost",
      { removed: ["requireUser"], added: ["audit", "audit"] },
      "no longer calls `requireUser`, now calls `audit`",
    ],
    ["resolved elsewhere", { modified: ["save"] }, "calls another `save`"],
    ["many", { removed: ["a", "b", "c", "d", "e"] }, "no longer calls `a`, `b`, `c` and 2 more"],
  ])("says of the calls a row stands for what was %s", (_, calls, words) => {
    const changes = [edited("save", callsDelta(calls)), ...argumentEdits]
    const md = projectChanges(changes, { maxBytes: 2_800, changedSource: () => says })
    expect(sectionOf(md, HEADING)).toContain(
      `- \`save\` *(function)* — \`src/save.ts:1\` · ${words}`,
    )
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

  it.each<[string, string, string, [string, string]]>([
    [
      "near the end",
      `run("${"x".repeat(300)}", 1)`,
      `run("${"x".repeat(300)}", 2)`,
      [`...${"x".repeat(57)}", 1)`, `...${"x".repeat(57)}", 2)`],
    ],
    [
      "with more to come after",
      `${"x".repeat(300)}a${"y".repeat(300)}`,
      `${"x".repeat(300)}b${"y".repeat(300)}`,
      [`...${"x".repeat(60)}a${"y".repeat(139)}...`, `...${"x".repeat(60)}b${"y".repeat(139)}...`],
    ],
    [
      "without splitting a character",
      `${"😀".repeat(150)}a`,
      `${"😀".repeat(150)}b`,
      [`...${"😀".repeat(30)}a`, `...${"😀".repeat(30)}b`],
    ],
  ])("are cut around where two long ones differ: %s", (_, was, now, [cutWas, cutNow]) => {
    expect(
      blockOf(edited("sync"), source(...linesOf("base", was), ...linesOf("head", now))),
    ).toEqual([`- source     ${cutWas}  base L2`, `+ source     ${cutNow}  L2`])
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
