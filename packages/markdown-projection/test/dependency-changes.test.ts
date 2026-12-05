import {
  added,
  call,
  changed,
  dependency,
  makeDiff,
  makeSymbol,
  removed,
  sectionOf,
} from "@aburi/test-support"
import type { Dependency, DependencyUnknown, SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectDiff } from "../src"

const HEADING = "## 🔗 Dependency changes"

const callEdge = (from: string, to: string): Dependency =>
  dependency({ from: `ts:src/${from}.ts#${from}`, to: `ts:src/${to}.ts#${to}`, via: "call" })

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
  const symbol = (name: string, calls: string[] = []) =>
    makeSymbol({
      id: `ts:src/${name}.ts#${name}`,
      name,
      calls: calls.map((callee, at) =>
        call({ target: callee, line: at + 1, resolved: `ts:src/${callee}.ts#${callee}` }),
      ),
    })
  const callsDelta = (lists: { added?: string[]; removed?: string[]; modified?: string[] }) => {
    const calls = (names: string[] = []) =>
      names.map((callee) => call({ target: callee, resolved: `ts:src/${callee}.ts#${callee}` }))
    return {
      added: calls(lists.added),
      removed: calls(lists.removed),
      modified: calls(lists.modified),
    }
  }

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

  it("leaves out each call an Added, Removed or changed entry writes, and says how many", () => {
    const logicChange = changed(
      symbol("checkout", ["charge"]),
      { logicChanged: true, calls: callsDelta({ added: ["notify"], removed: ["charge"] }) },
      symbol("checkout", ["notify"]),
    )
    expect(
      section(
        [added(symbol("fresh", ["helper"])), removed(symbol("gone", ["helper"])), logicChange],
        [
          callEdge("fresh", "helper"),
          callEdge("checkout", "notify"),
          dependency({ from: "ts:src/fresh.ts#fresh", to: "ts:src/types.ts#Order", via: "import" }),
        ],
        [callEdge("gone", "helper"), callEdge("checkout", "charge")],
      ),
    ).toEqual([
      HEADING,
      "",
      "_4 call edges are left out: the entry of each caller above writes the call. `diff.json` holds every edge._",
      "",
      "### Symbol-level added",
      "",
      "<details>",
      "<summary>1 edge</summary>",
      "",
      "- from `src/fresh.ts` into `src/types.ts`: `fresh` imports `Order`",
      "",
      "</details>",
      "",
    ])
  })

  it("leaves out both ends of a call that now resolves elsewhere, which its entry writes as changed", () => {
    const before = makeSymbol({
      id: "ts:src/checkout.ts#checkout",
      name: "checkout",
      calls: [call({ target: "price", resolved: "ts:src/price.ts#price" })],
    })
    const after = {
      ...before,
      calls: [call({ target: "price", resolved: "ts:src/pricing.ts#price" })],
    }
    const change = changed(
      before,
      {
        apiChanged: true,
        calls: { added: [], removed: [], modified: after.calls },
      },
      after,
    )

    expect(
      section(
        [change],
        [dependency({ from: before.id, to: "ts:src/pricing.ts#price", via: "call" })],
        [dependency({ from: before.id, to: "ts:src/price.ts#price", via: "call" })],
      ),
    ).toBeNull()
  })

  it.each<[string, SymbolChange[], SymbolChange["status"][] | undefined]>([
    ["whose caller did not change, as when its callee was replaced", [], undefined],
    [
      "whose caller's entry writes no call, as a syntax-only change's does not",
      [
        changed(
          symbol("checkout"),
          { syntaxChanged: true, calls: callsDelta({ added: ["notify"] }) },
          symbol("checkout", ["notify"]),
        ),
      ],
      undefined,
    ],
    [
      "whose caller the report leaves out",
      [added(symbol("checkout", ["notify"])), removed(symbol("gone"))],
      ["removed"],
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
    expect(section(symbols, [callEdge("checkout", "notify")], [], statuses)).toEqual([
      HEADING,
      "",
      "### Symbol-level added",
      "",
      "<details>",
      "<summary>1 edge</summary>",
      "",
      "- from `src/checkout.ts` into `src/notify.ts`: `checkout` calls `notify`",
      "",
      "</details>",
      "",
    ])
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
