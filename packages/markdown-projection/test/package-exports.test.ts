import {
  changed,
  headings,
  makeDiff,
  type PublicNameOverrides,
  publicName,
  publicNamesChanged,
  sectionOf,
} from "@aburi/test-support"
import type { PublicNameChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { type ProjectDiffOptions, projectDiff, projectDiffSummaryLine } from "../src"
import { namedSymbol } from "./fixtures"
import { bytes, noteOf } from "./markdown"

const HEADING = "## 📤 Package exports"
const ENTRY = "src/index.ts"

const lost = (name: string | PublicNameOverrides, file = ENTRY): PublicNameChange => ({
  file,
  before: publicName(name),
})
const gained = (name: string | PublicNameOverrides, file = ENTRY): PublicNameChange => ({
  file,
  after: publicName(name),
})
const inDb = (name: string): PublicNameOverrides => ({ name, symbols: [`ts:src/db.ts#${name}`] })

const diffOf = (...changes: PublicNameChange[]) =>
  makeDiff({
    components: { added: [], removed: [], changed: [publicNamesChanged("lib", ...changes)] },
  })

const sectionFor = (changes: readonly PublicNameChange[], options: ProjectDiffOptions = {}) =>
  sectionOf(projectDiff(diffOf(...changes), options), HEADING)

describe("projectDiff — Package exports", () => {
  it("writes each name lost, gained and led elsewhere under the module that exports it", () => {
    expect(
      sectionFor([
        lost(inDb("load")),
        gained(inDb("read")),
        {
          file: ENTRY,
          before: publicName(inDb("save")),
          after: publicName({ ...inDb("save"), symbols: ["ts:src/other.ts#save"] }),
        },
        { ...lost(inDb("run"), "src/cli.ts"), baseFile: "src/bin.ts" },
      ]),
    ).toEqual([
      HEADING,
      "",
      "### `lib`",
      "**File**: `src/index.ts`",
      "",
      "```diff",
      "- export     load → src/db.ts#load",
      "+ export     read → src/db.ts#read",
      "- export     save → src/db.ts#save",
      "+ export     save → src/other.ts#save",
      "```",
      "",
      "### `lib`",
      "**File**: `src/cli.ts` (from `src/bin.ts`)",
      "",
      "```diff",
      "- export     run → src/db.ts#run",
      "```",
      "",
    ])
  })

  it.each<[string, PublicNameOverrides, string]>([
    ["a package", { name: "z", package: "zod" }, "z → zod"],
    [
      "a package's export of another name",
      { name: "z", package: "zod", member: "core" },
      "z → zod#core",
    ],
    ["a module exported whole", { name: "ns", file: "src/db.ts", member: "*" }, "ns → src/db.ts"],
    ["the star export of a package", { name: "*", package: "ws" }, "* → ws"],
    [
      "two declarations star exports disagree on",
      { name: "save", symbols: ["ts:src/a.ts#save", "ts:src/b.ts#save"] },
      "save → src/a.ts#save or src/b.ts#save",
    ],
    ["nowhere the scan could say", { name: "save" }, "save"],
    [
      "a class exported as a type alone",
      { ...inDb("Store"), typeOnly: true },
      "Store → src/db.ts#Store  # type only",
    ],
  ])("says where a name leads: %s", (_label, name, row) => {
    expect(sectionFor([lost(name)])).toContain(`- export     ${row}`)
  })

  it("names what came with its Symbol, and what a side could not read, apart from the rest", () => {
    expect(
      sectionFor([
        lost(inDb("load")),
        { ...gained(inDb("fresh")), newSymbols: true },
        { ...gained(inDb("other")), newSymbols: true },
        { ...lost(inDb("save")), unread: ["src/a.ts", "src/b.ts"] },
      ]).slice(5),
    ).toEqual([
      "```diff",
      "- export     load → src/db.ts#load",
      "```",
      "",
      "_New, with what they lead to:_ `fresh`, `other`",
      "",
      "_Not compared, since a side did not read `src/a.ts` and `src/b.ts`:_ `save`",
      "",
    ])
  })

  it("counts the names past the twentieth of a line", () => {
    const fresh = Array.from(
      { length: 23 },
      (_, i): PublicNameChange => ({
        ...gained(inDb(`fresh${i}`)),
        newSymbols: true,
      }),
    )
    expect(sectionFor(fresh).find((line) => line.startsWith("_New"))).toMatch(
      /`fresh19` and 3 more$/,
    )
  })

  it("stands in for the Component's row, which would name no field", () => {
    expect(headings(projectDiff(diffOf(lost("load"))))).toEqual([HEADING])
  })

  it("keeps names and files alone where the size cap leaves no room for the rest", () => {
    const changes = [
      ...Array.from({ length: 40 }, (_, i) => ({
        file: ENTRY,
        before: publicName(inDb(`save${i}`)),
        after: publicName({ ...inDb(`save${i}`), symbols: [`ts:src/other.ts#save${i}`] }),
      })),
      lost("gone"),
      gained("made"),
    ]
    const whole = projectDiff(diffOf(...changes))
    const capped = projectDiff(diffOf(...changes), { maxBytes: bytes(whole) - 1 })
    expect(noteOf(capped)).toMatch(/1 section lists names only.*: 📤 Package exports\./)
    const rows = sectionOf(capped, HEADING).filter((line) => line.startsWith("- "))
    expect([rows[0], ...rows.slice(-2)]).toEqual([
      "- `save0` of `lib` — `src/index.ts` (led elsewhere)",
      "- `gone` of `lib` — `src/index.ts` (lost)",
      "- `made` of `lib` — `src/index.ts` (gained)",
    ])
  })
})

describe("projectDiff — the Summary over package exports", () => {
  it.each<[string, PublicNameChange[], string | null]>([
    ["one lost", [lost("load")], "1 package export changed"],
    ["a lost and a gained one", [lost("load"), gained("read")], "2 package exports changed"],
    ["one that came with its Symbol", [{ ...gained("fresh"), newSymbols: true }], null],
    ["one a side could not read", [{ ...lost("load"), unread: ["src/db.ts"] }], null],
  ])("counts %s", (_label, changes, counted) => {
    const diff = diffOf(...changes)
    const summary = projectDiff(diff)
      .split("\n")
      .find((line) => line.startsWith("**Summary**"))
    for (const line of [summary, projectDiffSummaryLine(diff)]) {
      if (counted === null) expect(line).not.toContain("package export")
      else expect(line).toMatch(new RegExp(` · ${counted}$`))
    }
  })

  it("says nothing of them where none changed", () => {
    const diff = makeDiff({ symbols: [changed(namedSymbol("api"), { apiChanged: true })] })
    expect(projectDiffSummaryLine(diff)).toBe("+0 -0 ~0 ↔0 ⤴0")
  })
})
