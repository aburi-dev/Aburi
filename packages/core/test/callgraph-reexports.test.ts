import {
  importEdge,
  namespaceReexportEdge,
  reexportEdge,
  starReexportEdge,
} from "@aburi/test-support"
import type { ImportEdge, Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { type ResolveCallGraphInput, resolveCallGraph } from "../src/callgraph"
import { edgesOf, type ImportClause, withCalls } from "./fixtures/callgraph"
import { makeSymbol } from "./fixtures/ir"

/** Each module's import edges, by file. */
type Modules = Readonly<Record<string, readonly ImportClause[]>>

function importing(source: string, ...names: string[]): ImportClause {
  return { source, symbols: names }
}

/** One call from each file's `caller`, over modules written as their edges. */
function resolveThrough(
  calls: Readonly<Record<string, string>>,
  modules: Modules,
  callees: readonly IRSymbol[],
  input: Partial<ResolveCallGraphInput> = {},
) {
  const callers = Object.entries(calls).map(([file, target]) =>
    withCalls(`ts:${file}#caller`, [{ target, line: 3 }], { component: "billing" }),
  )
  const importsByFile = new Map<string, readonly ImportEdge[]>(
    Object.entries(modules).map(([file, edges]) => [file, edges.map(importEdge)]),
  )
  return resolveCallGraph({
    symbols: [...callers, ...callees],
    importsByFile,
    moduleFiles: new Map([["ts", new Set(importsByFile.keys())]]),
    ...input,
  })
}

type Result = ReturnType<typeof resolveCallGraph>

const bucketsOf = (result: Result) => result.diagnostics.map((d) => [d.bucket, d.candidates])

const STAR_MODULES = Array.from({ length: 3000 }, (_, index) => `./m${index}`)

const classes = (...ids: string[]) => ids.map((id) => makeSymbol(id, { kind: "class" }))

describe("a call through a barrel", () => {
  it.each<[string, string, Modules, string[], string]>([
    [
      "a named re-export",
      "X",
      { "src/a.ts": [importing("./barrel", "X")], "src/barrel.ts": [reexportEdge("./x", "X")] },
      ["ts:src/x.ts#X"],
      "ts:src/x.ts#X",
    ],
    [
      "a renaming re-export",
      "X",
      {
        "src/a.ts": [importing("./barrel", "X")],
        "src/barrel.ts": [reexportEdge("./x", "Y as X")],
      },
      ["ts:src/x.ts#Y", "ts:src/x.ts#X"],
      "ts:src/x.ts#Y",
    ],
    [
      "a re-exported default",
      "X",
      {
        "src/a.ts": [importing("./barrel", "X")],
        "src/barrel.ts": [reexportEdge("./x", "default as X")],
      },
      ["ts:src/x.ts#<default>", "ts:src/x.ts#X"],
      "ts:src/x.ts#<default>",
    ],
    [
      "a star re-export",
      "X",
      { "src/a.ts": [importing("./barrel", "X")], "src/barrel.ts": [starReexportEdge("./x")] },
      ["ts:src/x.ts#X"],
      "ts:src/x.ts#X",
    ],
    [
      "a chain of barrels",
      "X",
      {
        "src/a.ts": [importing("./barrel", "X")],
        "src/barrel.ts": [starReexportEdge("./inner")],
        "src/inner.ts": [reexportEdge("./x", "X")],
      },
      ["ts:src/x.ts#X"],
      "ts:src/x.ts#X",
    ],
    [
      "a directory's index",
      "X",
      { "src/a.ts": [importing("./lib", "X")], "src/lib/index.ts": [starReexportEdge("./x")] },
      ["ts:src/lib/x.ts#X"],
      "ts:src/lib/x.ts#X",
    ],
    [
      "an alias of the barrel's name",
      "Z",
      {
        "src/a.ts": [importing("./barrel", "X as Z")],
        "src/barrel.ts": [reexportEdge("./x", "X")],
      },
      ["ts:src/x.ts#X"],
      "ts:src/x.ts#X",
    ],
    [
      "a default import of a barrel that re-exports a name as its default",
      "Z",
      {
        "src/a.ts": [importing("./barrel", "default as Z")],
        "src/barrel.ts": [reexportEdge("./x", "X as default")],
      },
      ["ts:src/x.ts#X"],
      "ts:src/x.ts#X",
    ],
    [
      "a namespace import of a barrel",
      "b.X",
      {
        "src/a.ts": [{ source: "./barrel", symbols: "*", namespaceBinding: "b" }],
        "src/barrel.ts": [starReexportEdge("./x")],
      },
      ["ts:src/x.ts#X"],
      "ts:src/x.ts#X",
    ],
    [
      "a namespace re-export",
      "ns.f",
      {
        "src/a.ts": [importing("./barrel", "ns")],
        "src/barrel.ts": [namespaceReexportEdge("./x", "ns")],
      },
      ["ts:src/x.ts#f"],
      "ts:src/x.ts#f",
    ],
    [
      "the barrel's own declaration ahead of its star re-exports",
      "X",
      { "src/a.ts": [importing("./barrel", "X")], "src/barrel.ts": [starReexportEdge("./x")] },
      ["ts:src/barrel.ts#X", "ts:src/x.ts#X"],
      "ts:src/barrel.ts#X",
    ],
    [
      "a named re-export ahead of a star re-export",
      "X",
      {
        "src/a.ts": [importing("./barrel", "X")],
        "src/barrel.ts": [starReexportEdge("./x"), reexportEdge("./y", "X")],
      },
      ["ts:src/x.ts#X", "ts:src/y.ts#X"],
      "ts:src/y.ts#X",
    ],
    [
      "two star re-exports that lead to one declaration",
      "X",
      {
        "src/a.ts": [importing("./barrel", "X")],
        "src/barrel.ts": [starReexportEdge("./x"), starReexportEdge("./y")],
        "src/y.ts": [starReexportEdge("./x")],
      },
      ["ts:src/x.ts#X"],
      "ts:src/x.ts#X",
    ],
    [
      "a star re-export beside one of a package",
      "X",
      {
        "src/a.ts": [importing("./barrel", "X")],
        "src/barrel.ts": [starReexportEdge("lodash"), starReexportEdge("./x")],
      },
      ["ts:src/x.ts#X"],
      "ts:src/x.ts#X",
    ],
  ])("reaches the declaration through %s", (_label, target, modules, callees, to) => {
    const result = resolveThrough({ "src/a.ts": target }, modules, classes(...callees))
    expect(edgesOf(result)).toEqual([["ts:src/a.ts#caller", to, "high"]])
  })

  it("composes a dotted tail past the declaration", () => {
    const run = makeSymbol("ts:src/x.ts#X.run", { kind: "method" })
    const result = resolveThrough(
      { "src/a.ts": "X.run" },
      { "src/a.ts": [importing("./barrel", "X")], "src/barrel.ts": [reexportEdge("./x", "X")] },
      [...classes("ts:src/x.ts#X"), run],
    )
    expect(edgesOf(result)).toEqual([["ts:src/a.ts#caller", run.id, "high"]])
  })

  it("follows a bare specifier the barrel's language maps into the workspace", () => {
    const result = resolveThrough(
      { "src/a.ts": "X" },
      { "src/a.ts": [importing("./barrel", "X")], "src/barrel.ts": [reexportEdge("@app/x", "X")] },
      classes("ts:src/lib/x.ts#X"),
      {
        specifierPaths: new Map([
          ["src/barrel.ts", new Map([["@app/x", { paths: ["src/lib/x"] }]])],
        ]),
      },
    )
    expect(edgesOf(result)).toEqual([["ts:src/a.ts#caller", "ts:src/lib/x.ts#X", "high"]])
  })

  it("answers each barrel of a cycle that leads out of it", () => {
    const result = resolveThrough(
      { "src/a.ts": "X", "src/b.ts": "X" },
      {
        "src/a.ts": [importing("./one", "X")],
        "src/b.ts": [importing("./two", "X")],
        "src/one.ts": [starReexportEdge("./two"), starReexportEdge("./x")],
        "src/two.ts": [starReexportEdge("./one")],
      },
      classes("ts:src/x.ts#X"),
    )
    expect(edgesOf(result)).toEqual([
      ["ts:src/a.ts#caller", "ts:src/x.ts#X", "high"],
      ["ts:src/b.ts#caller", "ts:src/x.ts#X", "high"],
    ])
  })

  const disagreeing: Modules = {
    "src/a.ts": [importing("./barrel", "X")],
    "src/barrel.ts": [starReexportEdge("./x"), starReexportEdge("./y")],
  }

  it.each<[string, string, Modules, IRSymbol[], string[]]>([
    [
      "a call of the name",
      "X",
      disagreeing,
      classes("ts:src/x.ts#X", "ts:src/y.ts#X"),
      ["ts:src/x.ts#X", "ts:src/y.ts#X"],
    ],
    [
      "a member only one of them declares",
      "X.run",
      disagreeing,
      [
        ...classes("ts:src/x.ts#X", "ts:src/y.ts#X"),
        makeSymbol("ts:src/x.ts#X.run", { kind: "method" }),
      ],
      ["ts:src/x.ts#X", "ts:src/y.ts#X"],
    ],
    [
      "a member neither declares, though another class does",
      "X.run",
      disagreeing,
      [
        ...classes("ts:src/x.ts#X", "ts:src/y.ts#X"),
        makeSymbol("ts:src/z.ts#Z.run", { kind: "method" }),
      ],
      ["ts:src/x.ts#X", "ts:src/y.ts#X"],
    ],
    [
      "an export a drop rule removed against a kept one",
      "X",
      disagreeing,
      [
        makeSymbol("ts:src/x.ts#X", { derivedBy: ["export-keyword"], dropped: true }),
        makeSymbol("ts:src/y.ts#X", { derivedBy: ["export-keyword"] }),
      ],
      ["ts:src/y.ts#X"],
    ],
    [
      "a barrel that re-exports the conflict by name",
      "X",
      {
        "src/a.ts": [importing("./outer", "X")],
        "src/outer.ts": [reexportEdge("./barrel", "X")],
        "src/barrel.ts": [starReexportEdge("./x"), starReexportEdge("./y")],
      },
      classes("ts:src/x.ts#X", "ts:src/y.ts#X"),
      ["ts:src/x.ts#X", "ts:src/y.ts#X"],
    ],
    [
      "a module's own export against what its star re-export leads to",
      "X",
      {
        "src/a.ts": [importing("./barrel", "X")],
        "src/barrel.ts": [starReexportEdge("./one"), starReexportEdge("./x")],
        "src/one.ts": [starReexportEdge("./x")],
      },
      classes("ts:src/one.ts#X", "ts:src/x.ts#X"),
      ["ts:src/one.ts#X", "ts:src/x.ts#X"],
    ],
    [
      "a namespace against a declaration",
      "X.f",
      {
        "src/a.ts": [importing("./barrel", "X")],
        "src/barrel.ts": [starReexportEdge("./spaces"), starReexportEdge("./y")],
        "src/spaces.ts": [namespaceReexportEdge("./m", "X")],
      },
      [...classes("ts:src/y.ts#X"), makeSymbol("ts:src/m.ts#f", { kind: "function" })],
      ["ts:src/y.ts#X"],
    ],
    [
      "two namespaces",
      "X.f",
      {
        "src/a.ts": [importing("./barrel", "X")],
        "src/barrel.ts": [starReexportEdge("./one"), starReexportEdge("./two")],
        "src/one.ts": [namespaceReexportEdge("./m", "X")],
        "src/two.ts": [namespaceReexportEdge("./n", "X")],
      },
      ["ts:src/m.ts#f", "ts:src/n.ts#f"].map((id) => makeSymbol(id, { kind: "function" })),
      [],
    ],
  ])(
    "leaves a name two star re-exports disagree on unresolved, `ambiguous`, for %s",
    (_label, target, modules, callees, candidates) => {
      const result = resolveThrough({ "src/a.ts": target }, modules, callees)
      expect(result.edges).toEqual([])
      expect(bucketsOf(result)).toEqual([["ambiguous", candidates]])
    },
  )

  it("takes no default export through a star re-export", () => {
    const result = resolveThrough(
      { "src/a.ts": "X" },
      {
        "src/a.ts": [importing("./barrel", "default as X")],
        "src/barrel.ts": [starReexportEdge("./x")],
      },
      classes("ts:src/x.ts#<default>"),
    )
    expect(result.edges).toEqual([])
    expect(bucketsOf(result)).toEqual([["no-match", []]])
  })

  it.each<[string, Modules, readonly string[], string]>([
    [
      "takes a module's own export over what its star re-exports lead to",
      {
        "src/a.ts": [importing("./barrel", "X")],
        "src/barrel.ts": [starReexportEdge("./one")],
        "src/one.ts": [starReexportEdge("./x")],
      },
      ["ts:src/one.ts#X", "ts:src/x.ts#X"],
      "ts:src/one.ts#X",
    ],
    [
      "finds one answer in two re-exports of one declaration",
      {
        "src/a.ts": [importing("./barrel", "X")],
        "src/barrel.ts": [starReexportEdge("./one"), starReexportEdge("./two")],
        "src/one.ts": [reexportEdge("./x", "X")],
        "src/two.ts": [reexportEdge("./x", "X")],
      },
      ["ts:src/x.ts#X"],
      "ts:src/x.ts#X",
    ],
  ])("%s", (_label, modules, callees, to) => {
    const result = resolveThrough({ "src/a.ts": "X" }, modules, classes(...callees))
    expect(edgesOf(result)).toEqual([["ts:src/a.ts#caller", to, "high"]])
  })

  it("asks a barrel only of the modules its own star re-exports lead to", () => {
    const result = resolveThrough(
      { "src/a.ts": "X", "src/b.ts": "X" },
      {
        "src/a.ts": [importing("./one", "X")],
        "src/b.ts": [importing("./two", "X")],
        "src/one.ts": [starReexportEdge("./x")],
        "src/two.ts": [starReexportEdge("./y")],
      },
      classes("ts:src/x.ts#X", "ts:src/y.ts#Y"),
    )
    expect(edgesOf(result)).toEqual([["ts:src/a.ts#caller", "ts:src/x.ts#X", "high"]])
    expect(bucketsOf(result)).toEqual([["no-match", []]])
  })

  it.each<[string, Modules]>([
    [
      "name each other's export first and a declaration after it",
      {
        "src/one.ts": [reexportEdge("./two", "X"), reexportEdge("./x", "X")],
        "src/two.ts": [reexportEdge("./one", "X"), reexportEdge("./y", "X")],
      },
    ],
    [
      "reach one declaration, one of them through a guess",
      {
        "src/one.ts": [reexportEdge("./two", "X"), reexportEdge("./x", "X")],
        "src/two.ts": [reexportEdge("./one", "X"), reexportEdge("@app/x", "X")],
      },
    ],
    [
      "re-export the name one way and every name the other",
      {
        "src/one.ts": [reexportEdge("./two", "X"), reexportEdge("./x", "X")],
        "src/two.ts": [starReexportEdge("./one"), starReexportEdge("./y")],
      },
    ],
  ])("answers alike in any order of the calls where two barrels %s", (_label, barrels) => {
    const modules = {
      ...barrels,
      "src/a.ts": [importing("./one", "X")],
      "src/b.ts": [importing("./two", "X")],
    }
    const [forward, backward] = [
      { "src/a.ts": "X", "src/b.ts": "X" },
      { "src/b.ts": "X", "src/a.ts": "X" },
    ].map((calls) =>
      resolveThrough(calls, modules, classes("ts:src/x.ts#X", "ts:src/y.ts#X"), {
        specifierPaths: new Map([
          ["src/two.ts", new Map([["@app/x", { paths: [], guessed: ["src/x"] }]])],
        ]),
      }),
    )
    expect(backward?.edges).toEqual(forward?.edges)
    expect(backward?.diagnostics).toEqual(forward?.diagnostics)
  })

  it.each<[string, Modules]>([
    [
      "one barrel re-exports every module",
      { "src/index.ts": STAR_MODULES.map((module) => starReexportEdge(module)) },
    ],
    [
      "two barrels re-export half the modules each, and each other",
      {
        "src/index.ts": [
          starReexportEdge("./other"),
          ...STAR_MODULES.filter((_, index) => index % 2 === 0).map((m) => starReexportEdge(m)),
        ],
        "src/other.ts": [
          starReexportEdge("./index"),
          ...STAR_MODULES.filter((_, index) => index % 2 === 1).map((m) => starReexportEdge(m)),
        ],
      },
    ],
  ])(
    "resolves thousands of names through thousands of star re-exports where %s",
    (_label, barrels) => {
      const calls: Record<string, string> = {}
      const modules: Record<string, readonly ImportClause[]> = { ...barrels }
      const callees: IRSymbol[] = []
      STAR_MODULES.forEach((module, index) => {
        for (const name of [`first${index}`, `second${index}`, `third${index}`]) {
          calls[`src/${name}.ts`] = name
          modules[`src/${name}.ts`] = [importing("./index", name)]
          callees.push(makeSymbol(`ts:src/${module.slice(2)}.ts#${name}`))
        }
      })
      const result = resolveThrough(calls, modules, callees)
      expect(result.edges).toHaveLength(3 * STAR_MODULES.length)
    },
  )

  it("asks each barrel once per search where every barrel re-exports every other", () => {
    const barrels = Array.from({ length: 12 }, (_, index) => `src/b${index}.ts`)
    const modules: Modules = Object.fromEntries([
      ["src/a.ts", [importing("./b0", "X", "Y")]],
      ...barrels.map((file, index) => [
        file,
        [
          ...barrels
            .filter((other) => other !== file)
            .map((other) => starReexportEdge(`./${other.slice(4, -3)}`)),
          ...(index === barrels.length - 1 ? [starReexportEdge("./x")] : []),
        ],
      ]),
    ])
    const calls = { "src/a.ts": "X" }
    const found = resolveThrough(calls, modules, classes("ts:src/x.ts#X"))
    expect(edgesOf(found)).toEqual([["ts:src/a.ts#caller", "ts:src/x.ts#X", "high"]])
    const missing = resolveThrough({ "src/a.ts": "Y" }, modules, classes("ts:src/x.ts#X"))
    expect(bucketsOf(missing)).toEqual([["no-match", []]])
  })

  it.each<[string, Modules]>([
    [
      "a named re-export of a package",
      {
        "src/a.ts": [importing("./barrel", "sortBy")],
        "src/barrel.ts": [reexportEdge("lodash", "sortBy")],
      },
    ],
    [
      "a star re-export of a package no other star re-export answers for",
      {
        "src/a.ts": [importing("./barrel", "sortBy")],
        "src/barrel.ts": [starReexportEdge("lodash"), starReexportEdge("./x")],
      },
    ],
    [
      "a star re-export of a package beside a module re-exporting the name from a missing file",
      {
        "src/a.ts": [importing("./barrel", "sortBy")],
        "src/barrel.ts": [starReexportEdge("lodash"), starReexportEdge("./inner")],
        "src/inner.ts": [reexportEdge("./missing", "sortBy")],
      },
    ],
  ])("buckets a chain that leaves the workspace through %s `external`", (_label, modules) => {
    const result = resolveThrough({ "src/a.ts": "sortBy" }, modules, classes("ts:src/x.ts#X"))
    expect(result.edges).toEqual([])
    expect(bucketsOf(result)).toEqual([["external", []]])
  })

  it.each<[string, Modules]>([
    [
      "barrels that re-export it from each other",
      {
        "src/a.ts": [importing("./one", "Logger")],
        "src/one.ts": [starReexportEdge("./two")],
        "src/two.ts": [reexportEdge("./one", "Logger")],
      },
    ],
    [
      "a relative specifier naming no file",
      {
        "src/a.ts": [importing("./barrel", "Logger")],
        "src/barrel.ts": [reexportEdge("./missing", "Logger")],
      },
    ],
    [
      "a relative specifier naming no file, whose module also re-exports a package whole",
      {
        "src/a.ts": [importing("./barrel", "Logger")],
        "src/barrel.ts": [starReexportEdge("./inner")],
        "src/inner.ts": [reexportEdge("./missing", "Logger"), starReexportEdge("pino")],
      },
    ],
    [
      "a module that exports another name",
      {
        "src/a.ts": [importing("./barrel", "Logger")],
        "src/barrel.ts": [reexportEdge("./x", "Other")],
      },
    ],
    [
      "a type-only re-export",
      {
        "src/a.ts": [importing("./barrel", "Logger")],
        "src/barrel.ts": [{ source: "./logger", symbols: ["Logger"] }],
      },
    ],
    [
      "`export type *`",
      {
        "src/a.ts": [importing("./barrel", "Logger")],
        "src/barrel.ts": [{ source: "./logger", symbols: "*" }],
      },
    ],
    [
      "a workspace package whose manifest names no file the scan read",
      {
        "src/a.ts": [importing("./barrel", "Logger")],
        "src/barrel.ts": [reexportEdge("@acme/log/console", "Logger")],
      },
    ],
    [
      "a star re-export of such a workspace package beside another module's",
      {
        "src/a.ts": [importing("./barrel", "Logger")],
        "src/barrel.ts": [starReexportEdge("@acme/log"), starReexportEdge("./x")],
      },
    ],
  ])("goes on to the Component through %s, which ends with no answer", (_label, modules) => {
    const input = { workspacePackageNames: new Set(["@acme/log"]) }
    const callees = [
      ...classes("ts:src/logger.ts#Logger"),
      makeSymbol("ts:src/far.ts#Logger.log", { kind: "method", component: "billing" }),
    ]
    const bare = resolveThrough({ "src/a.ts": "Logger" }, modules, callees, input)
    expect(bare.edges).toEqual([])
    expect(bucketsOf(bare)).toEqual([["no-match", []]])
    const qualified = resolveThrough({ "src/a.ts": "Logger.log" }, modules, callees, input)
    expect(edgesOf(qualified)).toEqual([
      ["ts:src/a.ts#caller", "ts:src/far.ts#Logger.log", "medium"],
    ])
  })

  it("ends the search at a re-exported class that lacks the member", () => {
    const result = resolveThrough(
      { "src/a.ts": "Logger.log" },
      {
        "src/a.ts": [importing("./barrel", "Logger")],
        "src/barrel.ts": [starReexportEdge("./logger")],
      },
      [
        ...classes("ts:src/logger.ts#Logger"),
        makeSymbol("ts:src/far.ts#Logger.log", { kind: "method", component: "billing" }),
      ],
    )
    expect(result.edges).toEqual([])
    expect(bucketsOf(result)).toEqual([["no-match", []]])
  })
})

describe("a barrel that re-exports from a guess at a workspace package's sources", () => {
  const INDEX_RUN = "ts:packages/x/src/index.ts#run"
  const guessing = {
    specifierPaths: new Map([
      ["src/barrel.ts", new Map([["@app/x", { paths: [], guessed: ["packages/x/src/index"] }]])],
    ]),
  }

  it.each<[string, Modules, string, string?]>([
    [
      "only the guess reaches the declaration",
      {
        "src/a.ts": [importing("./barrel", "run")],
        "src/barrel.ts": [reexportEdge("@app/x", "run")],
      },
      "medium",
    ],
    [
      "another star export reaches it too, by a path the scan read",
      {
        "src/a.ts": [importing("./barrel", "run")],
        "src/barrel.ts": [starReexportEdge("@app/x"), starReexportEdge("../packages/x/src/index")],
      },
      "high",
    ],
    [
      "that star export is written first",
      {
        "src/a.ts": [importing("./barrel", "run")],
        "src/barrel.ts": [starReexportEdge("../packages/x/src/index"), starReexportEdge("@app/x")],
      },
      "high",
    ],
    [
      "a star export of the guess alone reaches the declaration",
      {
        "src/a.ts": [importing("./barrel", "run")],
        "src/barrel.ts": [starReexportEdge("@app/x")],
      },
      "medium",
    ],
    [
      "the guessed module star-exports the one that declares it",
      {
        "src/a.ts": [importing("./barrel", "run")],
        "src/barrel.ts": [starReexportEdge("@app/x")],
        "packages/x/src/index.ts": [starReexportEdge("./run")],
      },
      "medium",
      "ts:packages/x/src/run.ts#run",
    ],
  ])("resolves where %s, at %s confidence", (_case, modules, confidence, declared = INDEX_RUN) => {
    const result = resolveThrough({ "src/a.ts": "run" }, modules, [makeSymbol(declared)], guessing)
    expect(edgesOf(result)).toEqual([["ts:src/a.ts#caller", declared, confidence]])
  })
})
