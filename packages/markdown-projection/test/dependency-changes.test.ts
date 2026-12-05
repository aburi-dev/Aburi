import { dependency, makeDiff, sectionOf } from "@aburi/test-support"
import type { Dependency, DependencyUnknown } from "@aburi/types"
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
