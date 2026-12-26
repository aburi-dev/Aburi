import {
  call,
  changed,
  effect,
  errorFrom,
  languageId,
  logicChange,
  makeDiff,
  makeSymbol,
  movedChanged,
  relativePath,
  sectionOf,
  sliceId,
  sliceOf,
  symbolAt,
  withCallsTo,
  withRequestsTo,
} from "@aburi/test-support"
import type {
  Symbol as IRSymbol,
  LogicRename,
  SliceRecord,
  SymbolChange,
  SymbolUnknown,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { ProjectionInvariantError, projectDiff } from "../src"

const HEADING = "## 🧵 Slice View"

function sliceView(symbols: SymbolChange[], slices: SliceRecord[]): string[] {
  return sectionOf(projectDiff(makeDiff({ symbols, slices })), HEADING)
}

/** The rows of the call trees, members and continuations alike. */
function treeRows(lines: readonly string[]): string[] {
  return lines.filter((line) => line.trimStart().startsWith("- "))
}

/** Each member calling the next. */
function chain(prefix: string, length: number): IRSymbol[] {
  const members = Array.from({ length }, (_, i) => symbolAt("src/c.ts", `${prefix}${i}`, i + 1))
  return members.map((member, i) => {
    const next = members[i + 1]
    return next === undefined ? member : withCallsTo(member, [next, 1])
  })
}

const ctl = symbolAt("src/ctl.ts", "Ctl.route", 42)
const svc = symbolAt("src/svc.ts", "Svc.op", 88)
const repo = symbolAt("src/repo.ts", "Repo.save", 15)
const renamedField: LogicRename = { kind: "field", from: "Repo.rows", to: "Repo.records" }

describe("projectDiff — the Slice View", () => {
  it("is left out when there are no Slices, and when the diff does not say", () => {
    const diff = makeDiff({ symbols: [logicChange(ctl)] })
    const { slices: _, ...older } = diff
    expect(projectDiff(diff)).not.toContain("Slice View")
    expect(projectDiff(older)).toBe(projectDiff(diff))
  })

  it("draws a Slice as its calls, from the member nothing in it calls", () => {
    expect(
      sliceView(
        [
          logicChange(withCallsTo(ctl, [svc, 3])),
          logicChange(withCallsTo(svc, [repo, 5])),
          { status: "added", symbol: repo },
        ],
        [sliceOf(ctl, repo, svc)],
      ),
    ).toEqual([
      HEADING,
      "",
      "### From `Ctl.route` (3 symbols)",
      "",
      "Files: `src/ctl.ts`, `src/repo.ts`, `src/svc.ts`",
      "",
      "- `Ctl.route` — logic changed · `ctl.ts:42`",
      "  - `Svc.op` — logic changed · `svc.ts:88`",
      "    - `Repo.save` — new function · `repo.ts:15`",
      "",
    ])
  })

  it("draws a changed constructor under the member that builds its class, whether the class changed or not", () => {
    const err = symbolAt("src/errors.ts", "GitError", 1, { kind: "class" })
    const ctor = symbolAt("src/errors.ts", "GitError.constructor", 2, { kind: "constructor" })
    const run = logicChange(withCallsTo(ctl, [err, 3]))
    const row = "`GitError.constructor` — logic changed · `errors.ts:2`"
    expect(treeRows(sliceView([run, logicChange(ctor)], [sliceOf(ctl, ctor)]))).toEqual([
      "- `Ctl.route` — logic changed · `ctl.ts:42`",
      `  - ${row}`,
    ])
    expect(
      treeRows(sliceView([run, logicChange(err), logicChange(ctor)], [sliceOf(ctl, err, ctor)])),
    ).toEqual([
      "- `Ctl.route` — logic changed · `ctl.ts:42`",
      "  - `GitError` — logic changed · `errors.ts:1`",
      `  - ${row}`,
    ])
  })

  it("names a member by its file too where its name does not tell it apart", () => {
    const saveA = symbolAt("src/a/save.ts", "save", 3)
    const saveB = symbolAt("src/b/save.ts", "save", 7)
    const cli = withCallsTo(symbolAt("src/cli.ts", "<module>", 1), [saveA, 2])
    const setup = withCallsTo(symbolAt("test/init.test.ts", "<module>", 1), [saveB, 4])
    expect(
      sliceView([cli, setup, saveA, saveB].map(logicChange), [sliceOf(cli, setup, saveA, saveB)]),
    ).toEqual([
      HEADING,
      "",
      "### From `cli.ts <module>`, `init.test.ts <module>` (4 symbols)",
      "",
      "Files: `src/a/save.ts`, `src/b/save.ts`, `src/cli.ts`, `test/init.test.ts`",
      "",
      "- `cli.ts <module>` — logic changed · `cli.ts:1`",
      "  - `a/save.ts save` — logic changed · `a/save.ts:3`",
      "- `init.test.ts <module>` — logic changed · `init.test.ts:1`",
      "  - `b/save.ts save` — logic changed · `b/save.ts:7`",
      "",
    ])
  })

  it.each(["<module>", "<default>"])("names a lone %s by its file too", (name) => {
    const save = symbolAt("src/save.ts", "save", 3)
    const entry = withCallsTo(symbolAt("src/cli.ts", name, 1), [save, 2])
    expect(sliceView([entry, save].map(logicChange), [sliceOf(entry, save)])).toEqual([
      HEADING,
      "",
      `### From \`cli.ts ${name}\` (2 symbols)`,
      "",
      "Files: `src/cli.ts`, `src/save.ts`",
      "",
      `- \`cli.ts ${name}\` — logic changed · \`cli.ts:1\``,
      "  - `save` — logic changed · `save.ts:3`",
      "",
    ])
  })

  it("names a member by its file in its see-above and continued rows as well", () => {
    const members = chain("c", 7)
    const fifth = members[5]
    const first = members[0]
    if (fifth === undefined || first === undefined) throw new Error("unreachable: seven members")
    const named = { ...fifth, name: "<default>" }
    members[5] = named
    members[0] = { ...first, calls: [...first.calls, ...withCallsTo(first, [named, 2]).calls] }
    expect(treeRows(sliceView(members.map(logicChange), [sliceOf(...members)]))).toEqual([
      "- `c0` — logic changed · `c.ts:1`",
      "  - `c1` — logic changed · `c.ts:2`",
      "    - `c2` — logic changed · `c.ts:3`",
      "      - `c3` — logic changed · `c.ts:4`",
      "        - `c4` — logic changed · `c.ts:5`",
      "          - `c.ts <default>` — logic changed · `c.ts:6`",
      "  - `c.ts <default>` *(see above)*",
      "- `c.ts <default>` *(continued)*",
      "  - `c6` — logic changed · `c.ts:7`",
    ])
  })

  it("puts a caller's callees in the order it calls them and writes out a member once", () => {
    const lines = sliceView(
      [
        logicChange(withCallsTo(ctl, [repo, 9], [svc, 3])),
        logicChange(withCallsTo(svc, [repo, 5])),
        logicChange(repo),
      ],
      [sliceOf(ctl, repo, svc)],
    )
    expect(treeRows(lines)).toEqual([
      "- `Ctl.route` — logic changed · `ctl.ts:42`",
      "  - `Svc.op` — logic changed · `svc.ts:88`",
      "    - `Repo.save` — logic changed · `repo.ts:15`",
      "  - `Repo.save` *(see above)*",
    ])
  })

  it("starts from a member that calls only itself besides the others", () => {
    const a = symbolAt("src/x.ts", "a", 1)
    const b = symbolAt("src/x.ts", "b", 5)
    const lines = sliceView(
      [logicChange(withCallsTo(a, [a, 2], [b, 3])), logicChange(b)],
      [sliceOf(a, b)],
    )
    expect(lines).toContain("### From `a` (2 symbols)")
    expect(treeRows(lines)).toEqual([
      "- `a` — logic changed · `x.ts:1`",
      "  - `b` — logic changed · `x.ts:5`",
    ])
  })

  it("opens a ring of calls nothing outside it calls at its first member", () => {
    const a = symbolAt("src/a.ts", "a", 1)
    const b = symbolAt("src/b.ts", "b", 1)
    const lines = sliceView(
      [logicChange(withCallsTo(a, [b, 2])), logicChange(withCallsTo(b, [a, 2]))],
      [sliceOf(a, b)],
    )
    expect(lines).toContain("### From `a` (2 symbols)")
    expect(treeRows(lines)).toEqual([
      "- `a` — logic changed · `a.ts:1`",
      "  - `b` — logic changed · `b.ts:1`",
      "    - `a` *(see above)*",
    ])
  })

  it("opens a ring that calls another member at the ring, not at the member it calls", () => {
    const a = symbolAt("src/x.ts", "a", 1)
    const b = symbolAt("src/x.ts", "b", 10)
    const c = symbolAt("src/x.ts", "c", 20)
    const lines = sliceView(
      [
        logicChange(a),
        logicChange(withCallsTo(b, [c, 11])),
        logicChange(withCallsTo(c, [a, 21], [b, 22])),
      ],
      [sliceOf(a, b, c)],
    )
    expect(lines).toContain("### From `b` (3 symbols)")
    expect(treeRows(lines)).toEqual([
      "- `b` — logic changed · `x.ts:10`",
      "  - `c` — logic changed · `x.ts:20`",
      "    - `a` — logic changed · `x.ts:1`",
      "    - `b` *(see above)*",
    ])
  })

  it.each<[string, boolean, string]>([
    ["a ring alone", false, "### From `visit` (3 symbols)"],
    ["a ring beside a member nothing calls", true, "### From `main`, `visit` (4 symbols)"],
  ])("starts from each ring no start reaches, for %s", (_, withMain, heading) => {
    const helper = symbolAt("src/v.ts", "helper", 1)
    const main = symbolAt("src/v.ts", "main", 5)
    const visit = symbolAt("src/v.ts", "visit", 10)
    const visitChildren = symbolAt("src/v.ts", "visitChildren", 20)
    const ring = [
      logicChange(helper),
      logicChange(withCallsTo(visit, [helper, 11], [visitChildren, 12])),
      logicChange(withCallsTo(visitChildren, [visit, 21])),
    ]
    const lines = withMain
      ? sliceView(
          [...ring, logicChange(withCallsTo(main, [helper, 6]))],
          [sliceOf(helper, main, visit, visitChildren)],
        )
      : sliceView(ring, [sliceOf(helper, visit, visitChildren)])
    expect(lines).toContain(heading)
    expect(treeRows(lines).slice(-4)).toEqual([
      "- `visit` — logic changed · `v.ts:10`",
      `  - \`helper\` ${withMain ? "*(see above)*" : "— logic changed · `v.ts:1`"}`,
      "  - `visitChildren` — logic changed · `v.ts:20`",
      "    - `visit` *(see above)*",
    ])
  })

  it("carries a chain too deep to indent on from a row of its own", () => {
    const members = chain("c", 8)
    expect(treeRows(sliceView(members.map(logicChange), [sliceOf(...members)]))).toEqual([
      "- `c0` — logic changed · `c.ts:1`",
      "  - `c1` — logic changed · `c.ts:2`",
      "    - `c2` — logic changed · `c.ts:3`",
      "      - `c3` — logic changed · `c.ts:4`",
      "        - `c4` — logic changed · `c.ts:5`",
      "          - `c5` — logic changed · `c.ts:6`",
      "- `c5` *(continued)*",
      "  - `c6` — logic changed · `c.ts:7`",
      "    - `c7` — logic changed · `c.ts:8`",
    ])
  })

  it("carries on again a carried-on chain that is too deep itself", () => {
    const members = chain("c", 12)
    const rows = treeRows(sliceView(members.map(logicChange), [sliceOf(...members)]))
    expect(rows.filter((row) => row.endsWith("*(continued)*"))).toEqual([
      "- `c5` *(continued)*",
      "- `c10` *(continued)*",
    ])
    expect(rows.slice(-2)).toEqual([
      "- `c10` *(continued)*",
      "  - `c11` — logic changed · `c.ts:12`",
    ])
  })

  it("carries on each deep start's chain once, under that start's tree", () => {
    const a = chain("a", 8)
    const b = chain("b", 8).map((member) => ({
      ...member,
      source: { ...member.source, file: relativePath("src/d.ts") },
    }))
    const rows = treeRows(sliceView([...a, ...b].map(logicChange), [sliceOf(...a, ...b)]))
    expect(rows.filter((row) => !row.startsWith(" "))).toEqual([
      "- `a0` — logic changed · `c.ts:1`",
      "- `a5` *(continued)*",
      "- `b0` — logic changed · `d.ts:1`",
      "- `b5` *(continued)*",
    ])
  })

  it("writes the callees of a member at the deepest level in place when all are above", () => {
    const members = chain("c", 6)
    const last = members[5]
    const first = members[0]
    if (last === undefined || first === undefined) throw new Error("unreachable: six members")
    members[5] = withCallsTo(last, [first, 7])
    const rows = treeRows(sliceView(members.map(logicChange), [sliceOf(...members)]))
    expect(rows.slice(-2)).toEqual([
      "          - `c5` — logic changed · `c.ts:6`",
      "            - `c0` *(see above)*",
    ])
    expect(rows.join("\n")).not.toContain("*(continued)*")
  })

  it.each<[number, string]>([
    [3, "### From `s1`, `s2`, `s3` (4 symbols)"],
    [5, "### From `s1`, `s2`, `s3` and 2 more (6 symbols)"],
  ])("names up to three of the %i members it starts from", (count, heading) => {
    const hub = symbolAt("src/hub.ts", "hub", 1)
    const starts = Array.from({ length: count }, (_, i) => symbolAt("src/s.ts", `s${i + 1}`, 1))
    const lines = sliceView(
      [...starts.map((start) => logicChange(withCallsTo(start, [hub, 2]))), logicChange(hub)],
      [sliceOf(...starts, hub)],
    )
    expect(lines).toContain(heading)
  })

  it("labels each file by the fewest trailing segments that tell it apart", () => {
    const a = symbolAt("src/a/index.ts", "a", 1)
    const b = symbolAt("src/b/index.ts", "b", 2)
    const c = symbolAt("src/c.ts", "c", 3)
    const lines = sliceView(
      [logicChange(withCallsTo(a, [b, 2])), logicChange(withCallsTo(b, [c, 3])), logicChange(c)],
      [sliceOf(a, b, c)],
    )
    expect(lines).toContain("Files: `src/a/index.ts`, `src/b/index.ts`, `src/c.ts`")
    expect(treeRows(lines)).toEqual([
      "- `a` — logic changed · `a/index.ts:1`",
      "  - `b` — logic changed · `b/index.ts:2`",
      "    - `c` — logic changed · `c.ts:3`",
    ])
  })

  it("names the one file of a Slice that has one", () => {
    const a = symbolAt("src/x.ts", "a", 1)
    const b = symbolAt("src/x.ts", "b", 5)
    expect(
      sliceView([logicChange(withCallsTo(a, [b, 2])), logicChange(b)], [sliceOf(a, b)]),
    ).toContain("File: `src/x.ts`")
  })

  it("draws a call only the base made, between the members its ends became, as removed and last", () => {
    const formerRepo = symbolAt("src/old-repo.ts", "Repo.save", 3)
    const lines = sliceView(
      [
        changed(
          withCallsTo(ctl, [formerRepo, 1], [svc, 9]),
          { logicChanged: true },
          {
            calls: withCallsTo(ctl, [svc, 3]).calls,
          },
        ),
        logicChange(svc),
        movedChanged(formerRepo, repo, { logicChanged: true }),
      ],
      [sliceOf(ctl, repo, svc)],
    )
    expect(treeRows(lines)).toEqual([
      "- `Ctl.route` — logic changed · `ctl.ts:42`",
      "  - `Svc.op` — logic changed · `svc.ts:88`",
      "  - `Repo.save` *(call removed)* — moved from `src/old-repo.ts` to `src/repo.ts`; logic changed · `repo.ts:15`",
    ])
  })

  it("says a call to a member written out above was removed", () => {
    const lines = sliceView(
      [
        changed(
          withCallsTo(ctl, [repo, 1], [svc, 3]),
          { logicChanged: true },
          {
            calls: withCallsTo(ctl, [svc, 3]).calls,
          },
        ),
        logicChange(withCallsTo(svc, [repo, 5])),
        logicChange(repo),
      ],
      [sliceOf(ctl, repo, svc)],
    )
    expect(treeRows(lines)).toEqual([
      "- `Ctl.route` — logic changed · `ctl.ts:42`",
      "  - `Svc.op` — logic changed · `svc.ts:88`",
      "    - `Repo.save` — logic changed · `repo.ts:15`",
      "  - `Repo.save` *(call removed; see above)*",
    ])
  })

  it("draws the calls of a removed member as they were, as its row says it is gone", () => {
    const lines = sliceView(
      [{ status: "removed", symbol: withCallsTo(ctl, [svc, 3]) }, logicChange(svc)],
      [sliceOf(ctl, svc)],
    )
    expect(treeRows(lines)).toEqual([
      "- `Ctl.route` — removed function · `ctl.ts:42` (base)",
      "  - `Svc.op` — logic changed · `svc.ts:88`",
    ])
  })

  it.each<[SymbolUnknown["absentFrom"], string]>([
    ["head", " (base)"],
    ["base", ""],
  ])(
    "writes the location of an unknown member the %s scan skipped in the revision that read it",
    (absentFrom, mark) => {
      const gone = symbolAt("src/gone.ts", "purge", 9)
      const lines = sliceView(
        [
          logicChange(withCallsTo(ctl, [gone, 3])),
          { status: "unknown", symbol: gone, absentFrom, reason: "over-size" },
        ],
        [sliceOf(ctl, gone)],
      )
      expect(treeRows(lines)).toEqual([
        "- `Ctl.route` — logic changed · `ctl.ts:42`",
        `  - \`purge\` — unknown: the ${absentFrom} scan skipped this file (over-size) · \`gone.ts:9\`${mark}`,
      ])
    },
  )

  it("orders a call both revisions make by its line in the head", () => {
    const lines = sliceView(
      [
        changed(
          withCallsTo(ctl, [svc, 9], [repo, 3]),
          { logicChanged: true },
          {
            calls: withCallsTo(ctl, [svc, 3], [repo, 9]).calls,
          },
        ),
        logicChange(svc),
        logicChange(repo),
      ],
      [sliceOf(ctl, repo, svc)],
    )
    expect(lines.filter((line) => line.startsWith("  - "))).toEqual([
      "  - `Svc.op` — logic changed · `svc.ts:88`",
      "  - `Repo.save` — logic changed · `repo.ts:15`",
    ])
  })

  it.each<[string, SymbolChange, string]>([
    [
      "an added Symbol by its kind and the effects it has",
      {
        status: "added",
        symbol: {
          ...repo,
          kind: "method",
          effects: [
            effect({
              id: "db.write",
              target: "prisma.user.create",
              plugin: "effects-prisma",
              line: 3,
            }),
            effect({ id: "event.publish", target: "bus.emit", plugin: "effects-events", line: 4 }),
            effect({
              id: "db.write",
              target: "prisma.audit.create",
              plugin: "effects-prisma",
              line: 5,
            }),
          ],
        },
      },
      "new method with db.write, event.publish",
    ],
    [
      "a Symbol that became boilerplate",
      {
        status: "dropped-toggled",
        before: repo,
        after: { ...repo, dropped: true, dropReason: "DTO" },
        direction: "to-dropped",
      },
      "now dropped",
    ],
    [
      "a Symbol that stopped being boilerplate",
      { status: "dropped-toggled", before: repo, after: repo, direction: "to-kept" },
      "no longer dropped",
    ],
    [
      "every axis that moved, in words",
      changed(repo, {
        apiChanged: true,
        syntaxChanged: true,
        componentChanged: true,
        visibilityChanged: true,
      }),
      "API, syntax, component and visibility changed",
    ],
    ["two axes", changed(repo, { apiChanged: true, logicChanged: true }), "API and logic changed"],
    ["a syntax change alone", changed(repo, { syntaxChanged: true }), "other code changed"],
    [
      "a logic change a rename accounts for",
      changed(repo, { logicChanged: true, syntaxChanged: true, logicRenames: [renamedField] }),
      "renames only",
    ],
    [
      "a call lost beside a logic change a rename accounts for",
      changed(repo, {
        logicChanged: true,
        syntaxChanged: true,
        logicRenames: [renamedField],
        calls: { added: [], removed: [call({ target: "requireUser", line: 3 })], modified: [] },
      }),
      "other code changed; logic only by renames",
    ],
    [
      "an API change beside a logic change a rename accounts for",
      changed(repo, {
        apiChanged: true,
        logicChanged: true,
        syntaxChanged: true,
        logicRenames: [renamedField],
      }),
      "API and syntax changed; logic only by renames",
    ],
    [
      "the members of an interface merged into it",
      changed(repo, { syntaxChanged: true, shapeChanged: true }),
      "syntax and members changed",
    ],
    [
      "a confidence change",
      changed(repo, { confidenceChanged: true }, { confidence: "medium" }),
      "confidence changed",
    ],
    ["a change with no axis set", changed(repo), "nothing flagged"],
  ])("describes %s on its row", (_, change, followUp) => {
    expect(sliceView([change, logicChange(ctl)], [sliceOf(ctl, repo)])).toContain(
      `- \`Repo.save\` — ${followUp} · \`repo.ts:15\``,
    )
  })

  it("writes Slices in the order given", () => {
    const a = symbolAt("src/a.ts", "a", 1)
    const b = symbolAt("src/b.ts", "b", 1)
    const lines = sliceView(
      [
        logicChange(svc),
        logicChange(withCallsTo(ctl, [svc, 2])),
        logicChange(withCallsTo(a, [b, 2])),
        logicChange(b),
      ],
      [sliceOf(svc, ctl), sliceOf(a, b)],
    )
    expect(lines.filter((line) => line.startsWith("### "))).toEqual([
      "### From `Ctl.route` (2 symbols)",
      "### From `a` (2 symbols)",
    ])
  })

  it("folds the singleton Slices into one block after the others, one row per member", () => {
    const solo = symbolAt("src/util.ts", "formatMoney", 3)
    const lines = sliceView(
      [logicChange(ctl), logicChange(svc), logicChange(solo), logicChange(repo)],
      [
        sliceOf(ctl, svc),
        sliceOf(solo),
        { id: sliceId("slice:ts:src/elsewhere.ts#other"), members: [repo.id] },
      ],
    )
    expect(lines.slice(lines.indexOf("### Standalone changes"))).toEqual([
      "### Standalone changes",
      "",
      "<details>",
      "<summary>2 symbols with no resolved call to or from another symbol in this view</summary>",
      "",
      "- `formatMoney` — logic changed · `src/util.ts:3`",
      "- `Repo.save` — logic changed · `src/repo.ts:15`",
      "",
      "</details>",
      "",
    ])
  })

  it("counts a single singleton in the singular", () => {
    expect(sliceView([logicChange(ctl)], [sliceOf(ctl)])).toContain(
      "<summary>1 symbol with no resolved call to or from another symbol in this view</summary>",
    )
  })

  it("writes only the fold when every Slice is a singleton", () => {
    const lines = sliceView([logicChange(ctl), logicChange(svc)], [sliceOf(ctl), sliceOf(svc)])
    expect(lines.slice(0, 4)).toEqual([HEADING, "", "### Standalone changes", ""])
  })

  it.each<[string, SliceRecord, string, string]>([
    [
      "a member that has no change in the diff",
      sliceOf(ctl, svc),
      `a diff.symbols[] entry for member ${svc.id}`,
      `Slice(id=slice:${ctl.id})`,
    ],
    [
      "no members",
      { id: sliceId("slice:empty"), members: [] },
      "members[0]",
      "Slice(id=slice:empty)",
    ],
  ])(
    "refuses a Slice with %s, naming what it lacks and the Slice",
    async (_label, invalid, field, subject) => {
      const error = await errorFrom(ProjectionInvariantError, () =>
        sliceView([logicChange(ctl)], [invalid]),
      )
      expect(error).toMatchObject({ field, subject })
    },
  )
})

describe("projectDiff — requests in the Slice View", () => {
  const submit = symbolAt("web/form.ts", "submit", 3)
  const create = symbolAt("api/invoices.ts", "InvoicesController.create", 20)

  it("draws a request under the member that sends it, and opens no tree at the server", () => {
    const lines = sliceView(
      [
        logicChange(withRequestsTo(submit, [create, 4])),
        logicChange(withCallsTo(create, [svc, 22])),
        logicChange(svc),
      ],
      [sliceOf(create, svc, submit)],
    )
    expect(lines[2]).toBe("### From `submit` (3 symbols)")
    expect(treeRows(lines)).toEqual([
      "- `submit` — logic changed · `form.ts:3`",
      "  - `InvoicesController.create` *(request)* — logic changed · `invoices.ts:20`",
      "    - `Svc.op` — logic changed · `svc.ts:88`",
    ])
  })

  it.each<[string, SymbolChange, string]>([
    [
      "a request only the base sent, from a member the head still holds, as removed",
      changed(withRequestsTo(submit, [create, 4]), { logicChanged: true }, { effects: [] }),
      "  - `InvoicesController.create` *(request removed)* — logic changed · `invoices.ts:20`",
    ],
    [
      "a call, where the member both calls and sends a request to another",
      logicChange(withCallsTo(withRequestsTo(submit, [create, 4]), [create, 5])),
      "  - `InvoicesController.create` — logic changed · `invoices.ts:20`",
    ],
  ])("draws %s", (_, sender, row) => {
    const lines = sliceView([sender, logicChange(create)], [sliceOf(create, submit)])
    expect(treeRows(lines)).toEqual(["- `submit` — logic changed · `form.ts:3`", row])
  })

  it("says a request to a member written out above is one", () => {
    const lines = sliceView(
      [
        logicChange(withCallsTo(withRequestsTo(submit, [create, 4]), [svc, 2])),
        logicChange(withCallsTo(svc, [create, 90])),
        logicChange(create),
      ],
      [sliceOf(create, svc, submit)],
    )
    expect(treeRows(lines)).toEqual([
      "- `submit` — logic changed · `form.ts:3`",
      "  - `Svc.op` — logic changed · `svc.ts:88`",
      "    - `InvoicesController.create` — logic changed · `invoices.ts:20`",
      "  - `InvoicesController.create` *(request; see above)*",
    ])
  })

  it.each<[string, IRSymbol, IRSymbol, string]>([
    [
      "its starts",
      submit,
      makeSymbol({ id: "py:api/invoices.py#create", name: "create", language: languageId("py") }),
      "### From `submit` (2 symbols in py and ts)",
    ],
    [
      "its entry point",
      makeSymbol({ id: "py:web/form.py#submit", name: "submit", language: languageId("py") }),
      symbolAt("api/server.ts", "app__post__$invoices__d0", 3, {
        kind: "call",
        extKind: "framework:express:route",
        derivedBy: [
          "call-statement:app.post",
          "path-literal:/invoices",
          "framework:express:route:app.post",
        ],
      }),
      "### `POST /invoices` (2 symbols in py and ts)",
    ],
  ])(
    "names the languages of a Slice of more than one, headed by %s",
    (_, client, server, heading) => {
      const lines = sliceView(
        [logicChange(withRequestsTo(client, [server, 4])), logicChange(server)],
        [sliceOf(server, client)],
      )
      expect(lines[2]).toBe(heading)
    },
  )
})

describe("projectDiff — test code in the Slice View", () => {
  const inTest = (name: string, file = "test/svc.test.ts", ...calls: [IRSymbol, number][]) =>
    withCallsTo(symbolAt(file, name, 9, { inTestFile: true }), ...calls)
  const added = (symbol: IRSymbol): SymbolChange => ({ status: "added", symbol })

  it("opens and names a Slice at the code its tests reach, and counts the tests under it", () => {
    const tests = ["reads", "refuses", "saves"].map((name) => inTest(name, undefined, [svc, 10]))
    expect(
      sliceView(
        [
          logicChange(withCallsTo(svc, [repo, 5])),
          logicChange(repo),
          ...tests.slice(0, 2).map(added),
          ...tests.slice(2).map(logicChange),
        ],
        [sliceOf(repo, svc, ...tests)],
      ),
    ).toEqual([
      HEADING,
      "",
      "### From `Svc.op` (5 symbols, 3 in test files)",
      "",
      "Files: `src/repo.ts`, `src/svc.ts`",
      "",
      "- `Svc.op` — logic changed · `svc.ts:88`",
      "  - 3 test symbols in `test/svc.test.ts` reach this",
      "  - `Repo.save` — logic changed · `repo.ts:15`",
      "",
    ])
  })

  it.each<[string, SymbolChange[], string[]]>([
    [
      "through a helper of the tests",
      [
        added(inTest("reads", undefined, [inTest("setUp"), 10])),
        added(inTest("setUp", undefined, [svc, 3])),
      ],
      ["  - 2 test symbols in `test/svc.test.ts` reach this"],
    ],
    [
      "from more files than a row names",
      ["a", "b", "c", "d", "e"].map((name) =>
        added(inTest(name, `test/${name}.test.ts`, [svc, 10])),
      ),
      [
        "  - 5 test symbols in `test/a.test.ts`, `test/b.test.ts`, `test/c.test.ts` and 2 more reach this",
      ],
    ],
    [
      "no longer, the test being removed or its call",
      [
        added(inTest("reads", undefined, [svc, 10])),
        { status: "removed", symbol: inTest("saves", undefined, [svc, 10]) },
        changed(inTest("refuses", undefined, [svc, 10]), { logicChanged: true }, { calls: [] }),
      ],
      [
        "  - 1 test symbol in `test/svc.test.ts` reaches this",
        "  - 2 test symbols in `test/svc.test.ts` no longer reach this",
      ],
    ],
    [
      "through two helpers, or through one and by themselves, each test once",
      [
        added(inTest("setUp", "test/set-up.ts", [svc, 3])),
        added(inTest("serve", "test/serve.ts", [svc, 3])),
        added(inTest("reads", undefined, [inTest("setUp", "test/set-up.ts"), 10])),
        added(
          inTest(
            "saves",
            undefined,
            [inTest("setUp", "test/set-up.ts"), 10],
            [inTest("serve", "test/serve.ts"), 11],
          ),
        ),
        added(inTest("refuses", "test/a.test.ts", [svc, 9], [inTest("serve", "test/serve.ts"), 8])),
      ],
      [
        "  - 5 test symbols in `test/a.test.ts`, `test/serve.ts`, `test/set-up.ts` and 1 more reach this",
      ],
    ],
    [
      "no longer through a helper, unless they reach it some other way",
      [
        added(inTest("setUp", undefined, [svc, 3])),
        { status: "removed", symbol: inTest("saves", "test/old.test.ts", [inTest("setUp"), 10]) },
        changed(
          inTest("reads", undefined, [svc, 10]),
          { logicChanged: true },
          { calls: withCallsTo(inTest("reads"), [inTest("setUp"), 10]).calls },
        ),
      ],
      [
        "  - 2 test symbols in `test/svc.test.ts` reach this",
        "  - 1 test symbol in `test/old.test.ts` no longer reaches this",
      ],
    ],
    ["not at all, calling only one another", [added(inTest("idle"))], []],
  ])("counts the tests that reach a member %s", (_, tests, rows) => {
    const symbols = tests.map((change) => ("symbol" in change ? change.symbol : change.after))
    const lines = sliceView([logicChange(svc), ...tests], [sliceOf(svc, ...symbols)])
    expect(treeRows(lines)).toEqual(["- `Svc.op` — logic changed · `svc.ts:88`", ...rows])
  })

  it("counts a test under the first member it reaches, not under what that member calls", () => {
    const lines = sliceView(
      [
        logicChange(withCallsTo(ctl, [svc, 3])),
        logicChange(withCallsTo(svc, [repo, 5])),
        logicChange(repo),
        added(inTest("routes", "test/ctl.test.ts", [ctl, 2])),
        added(inTest("saves", "test/repo.test.ts", [repo, 2])),
      ],
      [
        sliceOf(
          ctl,
          repo,
          svc,
          inTest("routes", "test/ctl.test.ts"),
          inTest("saves", "test/repo.test.ts"),
        ),
      ],
    )
    expect(treeRows(lines)).toEqual([
      "- `Ctl.route` — logic changed · `ctl.ts:42`",
      "  - 1 test symbol in `test/ctl.test.ts` reaches this",
      "  - `Svc.op` — logic changed · `svc.ts:88`",
      "    - `Repo.save` — logic changed · `repo.ts:15`",
      "      - 1 test symbol in `test/repo.test.ts` reaches this",
    ])
  })

  it("draws test code that code outside the test files calls, under its caller", () => {
    const fake = inTest("fakeClock", "test/clock.ts")
    const lines = sliceView(
      [logicChange(withCallsTo(svc, [fake, 5])), added(fake)],
      [sliceOf(svc, fake)],
    )
    expect(treeRows(lines)).toEqual([
      "- `Svc.op` — logic changed · `svc.ts:88`",
      "  - `fakeClock` — new function · `clock.ts:9`",
    ])
  })

  it("marks no unresolved call of a test it does not draw", () => {
    const test = symbolAt("test/svc.test.ts", "reads", 9, {
      inTestFile: true,
      calls: [
        { target: "Svc.op", line: 10, resolved: svc.id },
        { target: "getRepo.save", line: 11, resolved: null },
      ],
    })
    const lines = sliceView(
      [logicChange(svc), added(test), logicChange(repo)],
      [sliceOf(svc, test), sliceOf(repo)],
    )
    expect(lines.join("\n")).not.toContain("⚠")
  })
})

describe("projectDiff — unresolved calls in the Slice View", () => {
  function unresolvedCaller(name: string, ...targets: string[]): IRSymbol {
    return symbolAt("src/ctl.ts", name, 1, {
      calls: targets.map((target, i) => ({ target, line: 2 + i, resolved: null })),
    })
  }

  const format = symbolAt("src/format.ts", "format", 4)

  /** `caller` in a Slice with `Svc.op`, and `others` in a Slice of their own. */
  function crossing(caller: IRSymbol, ...others: IRSymbol[]): string[] {
    return sliceView(
      [logicChange(caller), logicChange(svc), ...others.map(logicChange)],
      [sliceOf(caller, svc), sliceOf(...others)],
    )
  }

  it.each<[string, string[], string]>([
    [
      "one call",
      ["getRepo.save"],
      "> ⚠ 1 call below names a changed symbol in another Slice but was not resolved to it, so those Slices may belong together.",
    ],
    [
      "several calls",
      ["this.repo.save", "format"],
      "> ⚠ 2 calls below name a changed symbol in another Slice but were not resolved to it, so those Slices may belong together.",
    ],
  ])(
    "totals the calls naming a member of another Slice under the heading, for %s",
    (_, targets, note) => {
      expect(crossing(unresolvedCaller("Ctl.route", ...targets), repo, format)[2]).toBe(note)
    },
  )

  it("marks the member making such a call, naming each target once", () => {
    const lines = crossing(
      unresolvedCaller("Ctl.route", "getRepo.save", "join", "getRepo.save"),
      repo,
    )
    expect(lines).toContain(
      "- `Ctl.route` — logic changed · `ctl.ts:1` · ⚠ unresolved call to `getRepo.save`",
    )
    expect(lines).toContain("- `Svc.op` — logic changed · `svc.ts:88`")
  })

  it.each<[string, string, string, string]>([
    ["a method through a receiver named after its class", "Ctl.route", "getRepo.save", "Repo.save"],
    ["a method whose class is named after the receiver", "Ctl.route", "repo.save", "UserRepo.save"],
    [
      "a method whose class word the receiver's word begins with",
      "Ctl.route",
      "repository.save",
      "UserRepo.save",
    ],
    [
      "a method whose class word begins with the receiver's word",
      "Ctl.route",
      "users.findOne",
      "UserRepository.findOne",
    ],
    [
      "a method through a field of `this`, whatever it is called",
      "Ctl.route",
      "this.db.query",
      "Database.query",
    ],
    [
      "a method another class declares, through `this` in a method",
      "UserRepo.load",
      "this.save",
      "BaseRepo.save",
    ],
    [
      "a method another class declares, through `super`",
      "UserRepo.save",
      "super.save",
      "BaseRepo.save",
    ],
    ["a plain function by a bare call", "Ctl.route", "format", "format"],
  ])("takes a call to %s as such a call", (_, caller, target, member) => {
    expect(
      crossing(unresolvedCaller(caller, target), symbolAt("src/other.ts", member, 1)).join("\n"),
    ).toContain(`⚠ unresolved call to \`${target}\``)
  })

  it("does not take a call to a name the caller declares for one to a Symbol of that name", () => {
    const closureCaller = symbolAt("src/ctl.ts", "Ctl.route", 1, {
      calls: [{ target: "format", line: 2, resolved: null, local: true }],
    })
    expect(crossing(closureCaller, format).join("\n")).not.toContain("⚠")
  })

  it("marks a call only the base made", () => {
    const lines = sliceView(
      [
        changed(
          unresolvedCaller("Ctl.route", "getRepo.save"),
          { logicChanged: true },
          { calls: [] },
        ),
        logicChange(svc),
        logicChange(repo),
      ],
      [sliceOf(ctl, svc), sliceOf(repo)],
    )
    expect(lines.join("\n")).toContain("⚠ unresolved call to `getRepo.save`")
  })

  it("marks a singleton that makes such a call, an added one included", () => {
    const added = symbolAt("src/add.ts", "addedFn", 1, {
      calls: ["Repo.save", "Svc.op"].map((target) => ({ target, line: 2, resolved: null })),
    })
    expect(
      sliceView(
        [{ status: "added", symbol: added }, logicChange(repo), logicChange(svc)],
        [sliceOf(added), sliceOf(repo, svc)],
      ),
    ).toContain(
      "- `addedFn` — new function · `src/add.ts:1` · ⚠ unresolved calls to `Repo.save`, `Svc.op`",
    )
  })

  it.each<[string, string, string, string]>([
    ["a target no changed symbol is named after", "Ctl.route", "rows.push", "Repo.save"],
    ["a member of its own Slice", "Ctl.route", "svc.op", "Repo.save"],
    ["a target whose last segment is computed", "Ctl.route", "handlers.<computed>", "Repo.save"],
    ["a method through a receiver that names another class", "Ctl.route", "user.save", "Repo.save"],
    ["a method through a one-letter receiver", "Ctl.route", "e.save", "Repo.save"],
    [
      "a method through a receiver no name spells",
      "Ctl.route",
      "<computed>.save",
      "ComputedRepo.save",
    ],
    ["a method by a bare call", "Ctl.route", "save", "Repo.save"],
    ["a plain function through a receiver", "Ctl.route", "id.format", "format"],
    ["a method through `this` in a plain function", "handler", "this.save", "Repo.save"],
  ])("says nothing about an unresolved call to %s", (_, caller, target, member) => {
    expect(
      crossing(unresolvedCaller(caller, target), symbolAt("src/other.ts", member, 1)).join("\n"),
    ).not.toContain("⚠")
  })
})
