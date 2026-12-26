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

  /** `files` with the Symbols each declares, `ui/index.tsx` a module that declares none. */
  const holding = (files: Readonly<Record<string, string[]>>, client: readonly string[]): IR => ({
    ...makeIR({
      symbols: Object.entries(files).flatMap(([file, names]) =>
        names.map((name) => guarded(file, name, `${name}-logic`, "function")),
      ),
    }),
    moduleDirectives: client.map((file) => ({ file: relativePath(file), directives: [CLIENT] })),
  })

  it.each<[string, IR, IR, ModuleDirectiveChange[]]>([
    [
      "a barrel is left where its Symbols were",
      holding({ "ui/form.tsx": ["Form", "Field"] }, ["ui/form.tsx"]),
      holding({ "ui/form-impl.tsx": ["Form", "Field"] }, ["ui/form.tsx"]),
      [],
    ],
    [
      "a barrel it had takes a component's body in",
      holding({ "ui/form.tsx": ["Form"] }, ["ui/index.tsx"]),
      holding({ "ui/index.tsx": ["Form"] }, ["ui/index.tsx"]),
      [],
    ],
    [
      "it gains one as its body leaves",
      holding({ "ui/form.tsx": ["Form"] }, []),
      holding({ "ui/form-impl.tsx": ["Form"] }, ["ui/form.tsx"]),
      [{ file: "ui/form.tsx", added: [CLIENT], removed: [] }],
    ],
    [
      "it is deleted and one of its helpers kept in a new module",
      holding({ "ui/chart.tsx": ["Chart", "Legend", "formatAmount"] }, ["ui/chart.tsx"]),
      holding({ "lib/format.ts": ["formatAmount"] }, []),
      [],
    ],
    [
      "two modules that had it are merged into one without it, once",
      holding({ "ui/a.tsx": ["Form"], "ui/b.tsx": ["Field"] }, ["ui/a.tsx", "ui/b.tsx"]),
      holding({ "ui/both.tsx": ["Form", "Field"] }, []),
      [{ file: "ui/both.tsx", baseFile: "ui/a.tsx", added: [], removed: [CLIENT] }],
    ],
    [
      "one that had it takes in one that had not, which gains it",
      holding({ "ui/a.tsx": ["Form"], "ui/b.tsx": ["Field"] }, ["ui/a.tsx"]),
      holding({ "ui/both.tsx": ["Form", "Field"] }, ["ui/both.tsx"]),
      [{ file: "ui/both.tsx", baseFile: "ui/b.tsx", added: [CLIENT], removed: [] }],
    ],
    [
      "two that had it are merged into one that has it",
      holding({ "ui/a.tsx": ["Form"], "ui/b.tsx": ["Field"] }, ["ui/a.tsx", "ui/b.tsx"]),
      holding({ "ui/both.tsx": ["Form", "Field"] }, ["ui/both.tsx"]),
      [],
    ],
  ])("are the module's own where %s", (_label, base, head, changes) => {
    expect(changesBetween(base, head)).toEqual(changes)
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
