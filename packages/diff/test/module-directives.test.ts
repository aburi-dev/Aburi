import { makeIR, relativePath } from "@aburi/test-support"
import type { IR, ModuleDirectiveChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { diffOf, guarded, withSkipped } from "./helpers"

const CLIENT = "use client"

/** A document with a function `a` at each path of `functions`, and the directives modules open with. */
function app(functions: readonly string[], written: Readonly<Record<string, string[]>> = {}): IR {
  return {
    ...makeIR({
      symbols: functions.map((file) => guarded(file, "a", "logic", "function")),
    }),
    moduleDirectives: Object.entries(written).map(([file, directives]) => ({
      file: relativePath(file),
      directives,
    })),
  }
}

function changesBetween(
  base: IR,
  head: IR,
  renames: readonly [string, string][] = [],
): ModuleDirectiveChange[] | undefined {
  return diffOf(base, head, { gitRenames: new Map(renames) }).moduleDirectives
}

describe("the directives a module opens with, across an edit", () => {
  it("are named where the module lost, gained or swapped one, in path order", () => {
    const files = ["app/z.tsx", "app/b.tsx", "app/a.tsx", "app/kept.tsx"]
    expect(
      changesBetween(
        app(files, {
          "app/a.tsx": ["use cache", "use server"],
          "app/kept.tsx": [CLIENT],
          "app/z.tsx": [CLIENT],
        }),
        app(files, {
          "app/a.tsx": ["use cache: remote", "use server"],
          "app/b.tsx": [CLIENT],
          "app/kept.tsx": [CLIENT],
        }),
      ),
    ).toEqual([
      { file: "app/a.tsx", added: ["use cache: remote"], removed: ["use cache"] },
      { file: "app/b.tsx", added: [CLIENT], removed: [] },
      { file: "app/z.tsx", added: [], removed: [CLIENT] },
    ])
  })

  it.each<[string, IR, IR, [string, string][], ModuleDirectiveChange[]]>([
    [
      "git renamed",
      app(["a.tsx"], { "a.tsx": [CLIENT] }),
      app(["b.tsx"]),
      [["a.tsx", "b.tsx"]],
      [{ file: "b.tsx", baseFile: "a.tsx", added: [], removed: [CLIENT] }],
    ],
    [
      "all its Symbols say moved",
      app(["a.tsx"]),
      app(["a.client.tsx"], { "a.client.tsx": [CLIENT] }),
      [],
      [{ file: "a.client.tsx", baseFile: "a.tsx", added: [CLIENT], removed: [] }],
    ],
    [
      "git renamed as another took its place",
      app(["a.tsx"], { "a.tsx": [CLIENT] }),
      app(["b.tsx", "a.tsx"], { "b.tsx": [CLIENT] }),
      [["a.tsx", "b.tsx"]],
      [],
    ],
    [
      "moved with the directive it has",
      app(["a.tsx"], { "a.tsx": [CLIENT] }),
      app(["b.tsx"], { "b.tsx": [CLIENT] }),
      [],
      [],
    ],
  ])("are read over one module where %s", (_label, base, head, renames, changes) => {
    expect(changesBetween(base, head, renames)).toEqual(changes)
  })

  it("are no change of a module one side alone holds, whose Symbols say it came or went", () => {
    const without = app(["kept.tsx"])
    const holding = app(["kept.tsx", "other.tsx"], { "other.tsx": [CLIENT] })

    expect(changesBetween(without, holding)).toEqual([])
    expect(changesBetween(holding, without)).toEqual([])
  })

  it("are named for a module without a Symbol, which nothing else in the diff speaks of", () => {
    expect(
      changesBetween(app([], { "ui/index.ts": [CLIENT] }), app([], { "lib/index.ts": [CLIENT] })),
    ).toEqual([
      { file: "lib/index.ts", added: [CLIENT], removed: [] },
      { file: "ui/index.ts", added: [], removed: [CLIENT] },
    ])
  })

  it("are left out where a side did not read the module", () => {
    const skipping = (ir: IR) => withSkipped(ir, [{ path: "a.tsx", reason: "parse-failed" }])
    const written = app(["a.tsx"], { "a.tsx": [CLIENT] })

    expect(changesBetween(written, skipping(app([])))).toEqual([])
    expect(changesBetween(skipping(app([])), written)).toEqual([])
  })

  it("are left out where a document predates the list", () => {
    const written = app(["a.tsx"], { "a.tsx": [CLIENT] })
    const { moduleDirectives: _, ...older } = app(["a.tsx"])

    expect(changesBetween(older, written)).toEqual([])
    expect(changesBetween(written, older)).toEqual([])
  })
})
