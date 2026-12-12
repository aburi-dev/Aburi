import { component, makeIR, makeSymbol } from "@aburi/test-support"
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

/** `count` Symbols in `file`, held by `component`. */
function symbolsIn(file: string, count: number, component: string | null) {
  return Array.from({ length: count }, (_, at) =>
    makeSymbol({ id: `ts:${file}#f${at}`, name: `f${at}`, component }),
  )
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
      { from: SERVICE, lines: [20, 21] },
      { from: SEED, lines: [3] },
    ])
    expect(symbolOf(files, SERVICE).calls).toContainEqual({ to: null, target: "log", line: 12 })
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

  it("counts a Component's kept Symbols, and the effects they perform themselves", () => {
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
      { name: "db", symbols: 1, effects: [["db.write", 1]], chunks: [1] },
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

    it("lists the Symbols the head no longer holds, which no chunk holds", () => {
      const { changes } = workspaceOf(files)

      expect(changes?.removed).toEqual([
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
  it("refuses a script that does more than hand over one document", () => {
    expect(() => graphDocumentOf('aburiGraph({"kind":"index","ids":[]});\nalert(1)\n')).toThrow(
      "A graph data file calls aburiGraph with one document, and nothing else.",
    )
  })
})
