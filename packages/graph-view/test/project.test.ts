import {
  call,
  changed,
  component,
  effect,
  makeDiff,
  makeIR,
  makeSymbol,
  moved,
  removed,
} from "@aburi/test-support"
import type { IR, SymbolUnknown } from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  CHUNK_SYMBOL_LIMIT,
  GRAPH_INDEX_DATA,
  GRAPH_INDEX_HTML,
  GRAPH_WORKSPACE_DATA,
  type GraphChunk,
  type GraphIndex,
  type GraphSymbol,
  type GraphWorkspace,
  graphChunkPath,
  graphDocumentOf,
  projectGraph,
} from "../src/index"
import {
  CONTROLLER,
  documentAt,
  filesOf,
  HELPER,
  INSERT,
  LEGACY,
  SEED,
  SERVICE,
  symbolsIn,
  workspaceDiff,
  workspaceIR,
} from "./fixture"

function workspaceOf(files: ReadonlyMap<string, string>): GraphWorkspace {
  const document = documentAt(files, GRAPH_WORKSPACE_DATA)
  if (document.kind !== "workspace")
    throw new Error(`${GRAPH_WORKSPACE_DATA} holds a ${document.kind}`)
  return document
}

function chunksOf(files: ReadonlyMap<string, string>): GraphChunk[] {
  return [...files.keys()]
    .filter((path) => path.startsWith("data/chunks/"))
    .map((path) => documentAt(files, path))
    .flatMap((document) => (document.kind === "chunk" ? [document] : []))
}

function symbolOf(files: ReadonlyMap<string, string>, id: string): GraphSymbol {
  const symbol = chunksOf(files)
    .flatMap(({ symbols }) => symbols)
    .find((candidate) => candidate.id === id)
  if (symbol === undefined) throw new Error(`no chunk holds ${id}`)
  return symbol
}

describe("projectGraph", () => {
  it("writes the page, the workspace, the id index and a chunk for each Component's files", () => {
    const files = filesOf({ ir: workspaceIR(), diff: null })

    expect([...files.keys()]).toEqual([
      GRAPH_INDEX_HTML,
      GRAPH_WORKSPACE_DATA,
      GRAPH_INDEX_DATA,
      graphChunkPath(0),
      graphChunkPath(1),
      graphChunkPath(2),
    ])
    const workspace = workspaceOf(files)
    expect(workspace).toMatchObject({
      title: "aburi scan",
      generator: "aburi 0.0.0",
      chunkCount: 3,
      changes: null,
    })
    expect(chunksOf(files).map(({ symbols }) => symbols.map(({ id }) => id))).toEqual([
      [CONTROLLER, SERVICE],
      [INSERT, HELPER],
      [SEED],
    ])
  })

  it("lists every Symbol id in the index, sorted", () => {
    const index = documentAt(
      filesOf({ ir: workspaceIR(), diff: null }),
      GRAPH_INDEX_DATA,
    ) as GraphIndex

    expect(index.ids).toEqual([SERVICE, CONTROLLER, HELPER, INSERT, SEED].sort())
  })

  it("names the chunk each file's Symbols are in", () => {
    const files = filesOf({ ir: workspaceIR(), diff: null })
    const workspace = workspaceOf(files)

    for (const chunk of chunksOf(files)) {
      for (const symbol of chunk.symbols)
        expect(workspace.fileChunks[symbol.file]).toBe(chunk.index)
    }
  })

  it("fills a chunk with a Component's files up to the limit, and never splits a file", () => {
    const half = CHUNK_SYMBOL_LIMIT / 2
    const ir = makeIR({
      symbols: [
        ...symbolsIn("src/a.ts", half - 10, null),
        ...symbolsIn("src/b.ts", half, null),
        ...symbolsIn("src/c.ts", half, null),
        ...symbolsIn("src/d.ts", CHUNK_SYMBOL_LIMIT + 5, null),
      ],
    })
    const files = filesOf({ ir, diff: null })
    const workspace = workspaceOf(files)

    expect(workspace.files).toEqual(["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"])
    expect(workspace.fileChunks).toEqual([0, 0, 1, 2])
    expect(chunksOf(files).map(({ symbols }) => symbols.length)).toEqual([
      CHUNK_SYMBOL_LIMIT - 10,
      half,
      CHUNK_SYMBOL_LIMIT + 5,
    ])
  })

  it("lists each caller of a Symbol once, with the lines it calls from, and no call that resolved to none", () => {
    const files = filesOf({ ir: workspaceIR(), diff: null })

    expect(symbolOf(files, INSERT).callers).toEqual([
      { from: SERVICE, lines: [20, 21], callers: 1 },
      { from: SEED, lines: [3], callers: 0 },
    ])
    expect(symbolOf(files, SERVICE).calls).toContainEqual({
      to: null,
      target: "log",
      line: 12,
      calls: 0,
    })
  })

  it("keeps where a Symbol performs an effect, and the callees it reaches one through", () => {
    const files = filesOf({ ir: workspaceIR(), diff: null })

    expect(symbolOf(files, INSERT).effects).toEqual([
      { id: "db.write", target: "orders", line: 30, via: [], confidence: "high" },
    ])
    expect(symbolOf(files, CONTROLLER).effects).toEqual([
      { id: "db.write", target: "orders", line: null, via: [SERVICE], confidence: "high" },
    ])
    expect(symbolOf(files, CONTROLLER).boundaries).toEqual(["@Post('/orders')"])
    expect(symbolOf(files, HELPER)).toMatchObject({ dropped: true, dropReason: "empty body" })
  })

  it("joins each ordered pair of Components once, and leaves out a dependency within one or on a Symbol", () => {
    const workspace = workspaceOf(filesOf({ ir: workspaceIR(), diff: null }))

    expect(workspace.edges).toEqual([
      { from: 0, to: 1, via: ["call", "import"], effects: ["db.write"] },
    ])
  })

  it("rolls the calls and the effects that cross from one Component into another into the edge between them", () => {
    const write = { id: "db.write", target: "orders", plugin: "@aburi/effects-prisma" } as const
    const ir = makeIR({
      components: ["web", "auth", "db"].map((id) => component({ id, name: id })),
      symbols: [
        makeSymbol({
          id: "ts:web/page.ts#page",
          name: "page",
          component: "web",
          calls: [
            call({ target: "check", line: 2, resolved: "ts:auth/check.ts#check" }),
            call({ target: "save", line: 3, resolved: "ts:db/save.ts#save" }),
          ],
          effects: [effect({ ...write, propagated: true, derivedFrom: ["ts:db/save.ts#save"] })],
        }),
        makeSymbol({ id: "ts:auth/check.ts#check", name: "check", component: "auth" }),
        makeSymbol({
          id: "ts:db/save.ts#save",
          name: "save",
          component: "db",
          effects: [effect({ ...write, line: 4 })],
        }),
      ],
    })

    expect(workspaceOf(filesOf({ ir, diff: null })).edges).toEqual([
      { from: 0, to: 1, via: ["call"], effects: [] },
      { from: 0, to: 2, via: ["call"], effects: ["db.write"] },
    ])
  })

  it("names one run in every document it writes, a fresh one each time unless given, and when it was written", () => {
    const runsOf = (writtenAt: string | null) => {
      const documents = [...projectGraph({ ir: workspaceIR(), diff: null, writtenAt })]
        .filter(({ path }) => path !== GRAPH_INDEX_HTML)
        .map(({ contents }) => graphDocumentOf(contents))
      return {
        runs: new Set(documents.map(({ run }) => run)),
        writtenAt: documents.flatMap((document) =>
          document.kind === "workspace" ? [document.writtenAt] : [],
        ),
      }
    }

    const first = runsOf("2026-12-13T09:30:00.000Z")
    const second = runsOf(null)

    expect(first.runs.size).toBe(1)
    expect(second.runs.size).toBe(1)
    expect([...first.runs]).not.toEqual([...second.runs])
    expect(first.writtenAt).toEqual(["2026-12-13T09:30:00.000Z"])
    expect(second.writtenAt).toEqual([null])
  })

  it("counts the files the scan gave up on", () => {
    const ir = workspaceIR()
    const skipped: IR = {
      ...ir,
      stats: {
        ...ir.stats,
        skippedFiles: [
          { path: "src/huge.ts", reason: "over-size" },
          { path: "src/broken.ts", reason: "parse-failed" },
        ],
      },
    }

    expect(workspaceOf(filesOf({ ir, diff: null })).skippedFiles).toBe(0)
    expect(workspaceOf(filesOf({ ir: skipped, diff: null })).skippedFiles).toBe(2)
  })

  it("counts every Symbol of a Component, dropped ones included, and the effects they perform themselves", () => {
    const workspace = workspaceOf(filesOf({ ir: workspaceIR(), diff: null }))

    expect(
      workspace.components.map(({ name, symbols, effects, chunks }) => ({
        name,
        symbols,
        effects,
        chunks,
      })),
    ).toEqual([
      { name: "api", symbols: 2, effects: [], chunks: [0] },
      { name: "db", symbols: 2, effects: [["db.write", 1]], chunks: [1] },
    ])
    expect(workspace.unassigned).toMatchObject({ symbols: 1, chunks: [2], effects: [] })
  })

  it("has no unassigned set when every Symbol has a Component", () => {
    const ir = makeIR({
      components: [component({ id: "app", name: "app" })],
      symbols: symbolsIn("src/a.ts", 1, "app"),
    })

    expect(workspaceOf(filesOf({ ir, diff: null })).unassigned).toBeNull()
  })

  describe("over a diff", () => {
    const ir = workspaceIR()
    const files = filesOf({ ir, diff: workspaceDiff(ir) })

    it("says what changed of each Symbol the head holds, and the Slice it is in", () => {
      expect(symbolOf(files, SERVICE).change).toMatchObject({
        status: "changed",
        summary: expect.stringContaining("logic"),
      })
      expect(symbolOf(files, INSERT).change).toMatchObject({ status: "added" })
      expect(symbolOf(files, CONTROLLER).change).toBeNull()
      expect(symbolOf(files, SERVICE).slice).toBe(symbolOf(files, INSERT).slice)
      expect(symbolOf(files, CONTROLLER).slice).toBeNull()
    })

    it("puts no Symbol in a Slice when the diff was written before Slices were recorded", () => {
      const { slices: _, ...older } = workspaceDiff(ir)
      const projected = filesOf({ ir, diff: older })

      expect(workspaceOf(projected).changes?.slices).toEqual([])
      expect(symbolOf(projected, SERVICE).slice).toBeNull()
    })

    it("lays the changed lines of source over a Symbol whose edit nothing else shows", () => {
      const edited = changed(makeSymbol({ id: SERVICE, name: "place" }), { syntaxChanged: true })
      const projected = filesOf({
        ir,
        diff: makeDiff({ symbols: [edited] }),
        changedSource: () => ({
          lines: [{ revision: "head", line: 4, text: "retry()" }],
          membersOnly: false,
        }),
      })
      expect(symbolOf(projected, SERVICE).change?.lines).toEqual(["+ source     retry()  L4"])
    })

    it("lists the Symbols the head no longer holds, which no chunk holds", () => {
      const { changes } = workspaceOf(files)

      expect(changes?.absent).toEqual([
        {
          id: LEGACY,
          name: "oldHandler",
          kind: "function",
          file: "apps/api/src/legacy.ts",
          line: 3,
          change: expect.objectContaining({ status: "removed" }),
        },
      ])
      expect(chunksOf(files).flatMap(({ symbols }) => symbols.map(({ id }) => id))).not.toContain(
        LEGACY,
      )
    })

    it("says where the base declared a Symbol that moved", () => {
      const after = ir.symbols.find(({ id }) => id === SERVICE)
      if (after === undefined) throw new Error(`no ${SERVICE} in the fixture`)
      const before = makeSymbol({ id: "ts:apps/api/src/old.ts#OrderService.place", name: "place" })
      const movedFiles = filesOf({ ir, diff: makeDiff({ symbols: [moved(before, after)] }) })

      expect(symbolOf(movedFiles, SERVICE).change).toMatchObject({
        status: "moved",
        movedFrom: { file: "apps/api/src/old.ts", line: before.source.startLine },
      })
      expect(symbolOf(files, SERVICE).change?.movedFrom).toBeNull()
    })

    it("keeps a Symbol whose file the head's scan did not read apart from a removed one, and counts the files left out of the comparison", () => {
      const lost = makeSymbol({ id: "ts:apps/api/src/lost.ts#lost", name: "lost" })
      const unknown: SymbolUnknown = {
        status: "unknown",
        symbol: lost,
        absentFrom: "head",
        reason: "parse-failed",
      }
      const legacy = makeSymbol({ id: LEGACY, name: "oldHandler" })
      const diff = makeDiff({
        symbols: [unknown, removed(legacy)],
        notCompared: [
          { path: "apps/api/src/lost.ts", baseReason: "parse-failed", headReason: "parse-failed" },
        ],
        partlyRead: [
          { path: "apps/api/src/a.ts", base: null, head: { errorCount: 1, firstErrorLine: 3 } },
          { path: "apps/api/src/b.ts", base: { errorCount: 1, firstErrorLine: 3 }, head: null },
        ],
      })

      const { changes } = workspaceOf(filesOf({ ir, diff }))

      expect(changes?.absent.map(({ id, change }) => [id, change.status])).toEqual([
        [LEGACY, "removed"],
        ["ts:apps/api/src/lost.ts#lost", "unknown"],
      ])
      expect(changes).toMatchObject({ notCompared: 1, partlyRead: 2 })
      expect(workspaceOf(files).changes).toMatchObject({ notCompared: 0, partlyRead: 0 })
    })

    it("names the comparison and counts its changes", () => {
      const workspace = workspaceOf(files)

      expect(workspace.title).toBe("aburi diff main..HEAD")
      expect(workspace.changes).toMatchObject({
        base: "main",
        head: "HEAD",
        counts: { changed: 1, added: 1, removed: 1 },
      })
      expect(workspace.components.map(({ changed }) => changed)).toEqual([1, 1])
    })
  })

  it("names a merge base by the ref it was taken with", () => {
    const ir = workspaceIR()
    const { title, changes } = workspaceOf(
      filesOf({
        ir,
        diff: {
          ...workspaceDiff(ir),
          base: { ref: "0123456789".repeat(4), irSchema: "aburi.ir.v1.json", mergeBaseOf: "main" },
        },
      }),
    )

    expect(title).toBe("aburi diff merge base of main (0123456)..HEAD")
    expect(changes?.base).toBe("merge base of main (0123456)")
  })

  it("puts the title in the page as text", () => {
    const ir = workspaceIR()
    const diff = {
      ...workspaceDiff(ir),
      base: { ref: "<b>main</b>", irSchema: "aburi.ir.v1.json" },
    }
    const page = filesOf({ ir, diff }).get(GRAPH_INDEX_HTML) ?? ""

    expect(page).toContain("<title>aburi diff &lt;b&gt;main&lt;/b&gt;..HEAD · Aburi graph</title>")
    expect(page).not.toContain("<b>main</b>")
  })
})

describe("graphDocumentOf", () => {
  it.each([
    ["does more than hand over one document", 'aburiGraph({"kind":"index","ids":[]});\nalert(1)\n'],
    ["hands over null", "aburiGraph(null);\n"],
    ["hands over a string", 'aburiGraph("workspace");\n'],
    ["hands over an object with no kind", "aburiGraph({});\n"],
    ["hands over a kind the viewer does not read", 'aburiGraph({"kind":"report"});\n'],
  ])("refuses a script that %s", (_, contents) => {
    expect(() => graphDocumentOf(contents)).toThrow(
      "A graph data file calls aburiGraph with one document, and nothing else.",
    )
  })
})
