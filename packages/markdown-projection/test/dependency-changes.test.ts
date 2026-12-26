import {
  added,
  call,
  changed,
  dependency,
  makeDiff,
  makeSymbol,
  movedChanged,
  removed,
  sectionOf,
  symbolId,
} from "@aburi/test-support"
import type { Dependency, DependencyUnknown, SymbolChange, SymbolDelta } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectDiff } from "../src"
import { bytes, noteOf, withoutOverview } from "./markdown"

const HEADING = "## 🔗 Dependency changes"

const idOf = (name: string) => `ts:src/${name}.ts#${name}`

const callEdge = (from: string, to: string): Dependency =>
  dependency({ from: idOf(from), to: idOf(to), via: "call" })

function changes(
  added: Dependency[],
  removed: Dependency[] = [],
  unknown?: DependencyUnknown[],
): string[] {
  return sectionOf(
    projectDiff(
      makeDiff({ dependencies: { added, removed, ...(unknown === undefined ? {} : { unknown }) } }),
    ),
    HEADING,
  )
}

describe("projectDiff — Dependency changes", () => {
  it("groups component edges apart from edges with a Symbol at either end", () => {
    expect(
      changes(
        [
          callEdge("caller", "helper"),
          dependency({ from: "billing", to: "payments" }),
          dependency({ from: "billing", to: "ts:src/util.ts#format" }),
        ],
        [dependency({ from: "old", to: "gone" })],
      ),
    ).toEqual([
      HEADING,
      "",
      "### Component-level added",
      "- `billing` imports `payments`",
      "",
      "### Component-level removed",
      "- `old` imports `gone`",
      "",
      "### Symbol-level added",
      "",
      "<details>",
      "<summary>2 edges</summary>",
      "",
      "- from `src/caller.ts` into `src/helper.ts`: `caller` calls `helper`",
      "- `billing` imports `format` in `src/util.ts`",
      "",
      "</details>",
      "",
    ])
  })

  it("writes each pair of files and via once, a file's calls within itself before the files it reaches, each caller once with its callees", () => {
    const edge = (from: string, to: string, via: Dependency["via"] = "call") =>
      dependency({ from: `ts:${from}`, to: `ts:${to}`, via })
    expect(
      changes([
        dependency({ from: "billing", to: "ts:src/ast.ts#Node", via: "import" }),
        edge("src/ast.ts#Node.walk", "src/walk.ts#visit"),
        edge("src/walk.ts#Walker.visit", "src/ast.ts#Node", "inherit"),
        edge("src/walk.ts#Walker.visit", "src/ast.ts#firstChild"),
        edge("src/walk.ts#Walker.visit", "src/walk.ts#exitsFrom"),
        edge("src/walk.ts#Walker.visit", "src/walk.ts#scopeInside"),
        edge("src/walk.ts#wrapped", "src/ast.ts#firstChild"),
        edge("src/walk.ts#wrapped", "src/walk.ts#exitsFrom"),
      ]),
    ).toEqual([
      HEADING,
      "",
      "### Symbol-level added",
      "",
      "<details>",
      "<summary>8 edges</summary>",
      "",
      "- from `src/ast.ts` into `src/walk.ts`: `Node.walk` calls `visit`",
      "- within `src/walk.ts`:",
      "  - `Walker.visit` calls `exitsFrom`, `scopeInside`",
      "  - `wrapped` calls `exitsFrom`",
      "- from `src/walk.ts` into `src/ast.ts`:",
      "  - `Walker.visit` calls `firstChild`",
      "  - `wrapped` calls `firstChild`",
      "- from `src/walk.ts` into `src/ast.ts`: `Walker.visit` extends `Node`",
      "- `billing` imports `Node` in `src/ast.ts`",
      "",
      "</details>",
      "",
    ])
  })

  it("omits the section when nothing changed at any level", () => {
    expect(projectDiff(makeDiff())).not.toContain(HEADING)
  })
})

describe("projectDiff — Dependency changes beside the entries that write the calls", () => {
  const callTo = (callee: string, line = 1) =>
    call({ target: callee, line, resolved: idOf(callee) })
  const symbol = (name: string, calls: string[] = []) =>
    makeSymbol({ id: idOf(name), name, calls: calls.map((callee, at) => callTo(callee, at + 1)) })
  const callsDelta = (lists: { added?: string[]; removed?: string[] }) => ({
    added: (lists.added ?? []).map((callee) => callTo(callee)),
    removed: (lists.removed ?? []).map((callee) => callTo(callee)),
    modified: [],
  })
  /** `caller`, whose calls to `target` now resolve as `after` says, one per base call. */
  const resolvedAnew = (
    flags: Partial<SymbolDelta>,
    target: string,
    before: (string | null)[],
    after: (string | null)[],
  ) => {
    const calls = (resolved: (string | null)[]) =>
      resolved.map((to, at) => call({ target, line: at + 3, resolved: to }))
    const base = makeSymbol({ id: idOf("caller"), name: "caller", calls: calls(before) })
    return changed(
      base,
      {
        ...flags,
        calls: { added: [], removed: [], modified: calls(after), modifiedFrom: calls(before) },
      },
      { calls: calls(after) },
    )
  }
  const edgeFrom = (from: string, to: string): Dependency => dependency({ from, to, via: "call" })

  function section(
    symbols: SymbolChange[],
    added: Dependency[],
    removedEdges: Dependency[] = [],
    statuses?: SymbolChange["status"][],
  ): string[] | null {
    const md = projectDiff(
      makeDiff({ symbols, dependencies: { added, removed: removedEdges } }),
      statuses === undefined ? {} : { statuses },
    )
    return md.includes(HEADING) ? sectionOf(md, HEADING) : null
  }

  it("leaves out each call an Added, Removed, API, Logic, Moved + Changed or Confidence entry writes, and says how many", () => {
    const shipBefore = { ...symbol("ship", ["post"]), id: symbolId("ts:src/old/ship.ts#ship") }
    expect(
      section(
        [
          added(symbol("fresh", ["helper"])),
          removed(symbol("gone", ["helper"])),
          changed(
            symbol("quote"),
            { apiChanged: true, calls: callsDelta({ added: ["tax"] }) },
            symbol("quote", ["tax"]),
          ),
          changed(
            symbol("checkout", ["charge"]),
            { logicChanged: true, calls: callsDelta({ added: ["notify"], removed: ["charge"] }) },
            symbol("checkout", ["notify"]),
          ),
          movedChanged(shipBefore, symbol("ship", ["track"]), {
            logicChanged: true,
            calls: callsDelta({ added: ["track"], removed: ["post"] }),
          }),
          resolvedAnew({ confidenceChanged: true }, "rate", [null], [idOf("rate")]),
        ],
        [
          callEdge("fresh", "helper"),
          dependency({ from: idOf("fresh"), to: idOf("helper"), via: "import" }),
          callEdge("quote", "tax"),
          callEdge("checkout", "notify"),
          callEdge("ship", "track"),
          edgeFrom(idOf("caller"), idOf("rate")),
        ],
        [
          callEdge("gone", "helper"),
          callEdge("checkout", "charge"),
          edgeFrom(shipBefore.id, idOf("post")),
        ],
      ),
    ).toEqual([
      HEADING,
      "",
      "_8 call edges are left out: each caller's entry writes the call. `diff.json` holds every edge._",
      "",
      "### Symbol-level added",
      "",
      "<details>",
      "<summary>1 edge</summary>",
      "",
      "- from `src/fresh.ts` into `src/helper.ts`: `fresh` imports `helper`",
      "",
      "</details>",
      "",
    ])
  })

  it("counts a single call edge left out in the singular", () => {
    expect(
      section(
        [added(symbol("fresh", ["helper"]))],
        [callEdge("fresh", "helper"), callEdge("checkout", "notify")],
      )?.[2],
    ).toBe(
      "_1 call edge is left out: each caller's entry writes the call. `diff.json` holds every edge._",
    )
  })

  it("leaves out both ends of each call that now resolves to a Symbol of another name, whose entry prints what it resolved to before", () => {
    expect(
      section(
        [
          resolvedAnew(
            { apiChanged: true },
            "pay",
            [idOf("card"), idOf("bank")],
            [idOf("wallet"), idOf("wallet")],
          ),
        ],
        [edgeFrom(idOf("caller"), idOf("wallet"))],
        [edgeFrom(idOf("caller"), idOf("card")), edgeFrom(idOf("caller"), idOf("bank"))],
      ),
    ).toBeNull()
  })

  it("keeps both ends of a call whose old callee reads like the new one, as two functions of one name in two files do", () => {
    const [was, now] = ["ts:src/price.ts#price", "ts:src/pricing.ts#price"]
    const gained = [edgeFrom(idOf("caller"), now)]
    const lost = [edgeFrom(idOf("caller"), was)]
    expect(
      section([resolvedAnew({ apiChanged: true }, "pay", [was], [now])], gained, lost),
    ).toEqual(changes(gained, lost))
  })

  it("keeps both ends of a call whose diff does not say what it resolved to before", () => {
    const now = call({ target: "pay", line: 3, resolved: idOf("wallet") })
    const gained = [edgeFrom(idOf("caller"), idOf("wallet"))]
    const lost = [edgeFrom(idOf("caller"), idOf("card"))]
    const caller = changed(
      symbol("caller", ["card"]),
      { apiChanged: true, calls: { added: [], removed: [], modified: [now] } },
      { calls: [now] },
    )
    expect(section([caller], gained, lost)).toEqual(changes(gained, lost))
  })

  it.each<[string, SymbolChange[], SymbolChange["status"][] | undefined]>([
    ["whose caller did not change, as when its callee was replaced", [], undefined],
    [
      "whose caller's entry writes no call, as a rename-only change's does not",
      [
        changed(
          symbol("checkout", ["alert"]),
          {
            logicChanged: true,
            syntaxChanged: true,
            logicRenames: [{ kind: "symbol", from: "alert", to: "notify" }],
            calls: callsDelta({ added: ["notify"], removed: ["alert"] }),
          },
          symbol("checkout", ["notify"]),
        ),
      ],
      undefined,
    ],
    [
      "whose call the caller's entry does not write",
      [
        changed(
          symbol("checkout", ["notify"]),
          { logicChanged: true, calls: callsDelta({ added: ["audit"] }) },
          symbol("checkout", ["notify", "audit"]),
        ),
      ],
      undefined,
    ],
  ])("keeps a call edge %s", (_, symbols, statuses) => {
    expect(section(symbols, [callEdge("checkout", "notify")], [], statuses)).toEqual(
      changes([callEdge("checkout", "notify")]),
    )
  })
})

describe("projectDiff — Dependency changes under the size cap", () => {
  const callees = ["notify", "audit", "persist", "publish", "trace", "settle"]
  const callers = ["checkout", "refund", "invoice", "ledger"]
  const diff = makeDiff({
    symbols: callers.map((name) => {
      const calls = callees.map((callee, at) =>
        call({ target: callee, line: at + 2, resolved: idOf(callee) }),
      )
      return changed(
        makeSymbol({ id: idOf(name), name }),
        { logicChanged: true, calls: { added: calls, removed: [], modified: [] } },
        { calls },
      )
    }),
    dependencies: {
      added: [
        ...callers.map((name) => callEdge(name, "notify")),
        dependency({ from: idOf("checkout"), to: idOf("notify"), via: "import" }),
      ],
      removed: [],
    },
  })
  const noteIn = (md: string) => sectionOf(md, HEADING)[2]

  it("says each caller's entry writes the call while the cap leaves every entry whole", () => {
    const md = projectDiff(diff, { maxBytes: bytes(projectDiff(diff)) - 1 })

    expect(noteOf(md)).toContain("📋 Overview")
    expect(noteIn(md)).toBe(
      "_4 call edges are left out: each caller's entry writes the call. `diff.json` holds every edge._",
    )
  })

  it("points to the full report for the calls of an entry the cap shortened", () => {
    const md = projectDiff(diff, { maxBytes: bytes(withoutOverview(projectDiff(diff))) - 1 })

    expect(sectionOf(md, "## 🔧 Logic changes")[2]).toMatch(/^_Names and locations only/)
    expect(noteIn(md)).toBe(
      "_4 call edges are left out: each caller's entry writes the call, in the full report if the size cap shortened its section here. `diff.json` holds every edge._",
    )
  })
})

describe("projectDiff — the Unknown dependency group", () => {
  const lostEdge = callEdge("handleRequest", "log")

  it("names the edge, the side that lost the file, and why, after every group a reviewer reads as a change", () => {
    expect(
      changes(
        [dependency({ from: "billing", to: "payments" })],
        [callEdge("caller", "callee")],
        [
          {
            dependency: lostEdge,
            absentFrom: "head",
            lostFiles: [{ path: "src/handleRequest.ts", reason: "parse-failed" }],
          },
        ],
      ),
    ).toEqual([
      HEADING,
      "",
      "### Component-level added",
      "- `billing` imports `payments`",
      "",
      "### Symbol-level removed",
      "",
      "<details>",
      "<summary>1 edge</summary>",
      "",
      "- from `src/caller.ts` into `src/callee.ts`: `caller` calls `callee`",
      "",
      "</details>",
      "",
      "### Unknown — the other revision never read one end",
      "- `handleRequest` in `src/handleRequest.ts` calls `log` in `src/log.ts` — " +
        "the head scan skipped `src/handleRequest.ts` (parse-failed)",
      "",
    ])
  })

  it("names both files when the two endpoints went for different reasons", () => {
    const lines = changes(
      [],
      [],
      [
        {
          dependency: lostEdge,
          absentFrom: "base",
          lostFiles: [
            { path: "src/handleRequest.ts", reason: "parse-timeout" },
            { path: "src/log.ts", reason: "over-size" },
          ],
        },
      ],
    )
    expect(lines.at(-2)).toMatch(
      / — the base scan skipped `src\/handleRequest\.ts` \(parse-timeout\), `src\/log\.ts` \(over-size\)$/,
    )
  })

  it.each<[string, DependencyUnknown[] | undefined]>([
    ["nothing is unknown", []],
    ["the diff predates the field", undefined],
  ])("is left out when %s", (_, unknown) => {
    const md = projectDiff(
      makeDiff({
        dependencies: {
          added: [dependency({ from: "a", to: "b" })],
          removed: [],
          ...(unknown === undefined ? {} : { unknown }),
        },
      }),
    )
    expect(md).not.toContain("never read one end")
  })
})
