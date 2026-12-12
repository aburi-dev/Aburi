import { describe, expect, it } from "vitest"
import {
  GRAPH_INDEX_DATA,
  GRAPH_WORKSPACE_DATA,
  type GraphWorkspace,
  graphChunkPath,
} from "../../src/index"
import { GraphStore } from "../../src/viewer/store"
import { CONTROLLER, documentAt, filesOf, INSERT, SEED, workspaceIR } from "../fixture"

/** A store over the fixture's view, whose data files run as `run` lets them, recording each load. */
function storeOver(run: (path: string) => "runs" | "fails" | "runs empty" = () => "runs") {
  const files = filesOf({ ir: workspaceIR(), diff: null })
  const workspace = documentAt(files, GRAPH_WORKSPACE_DATA) as GraphWorkspace
  const loads: string[] = []
  const store: GraphStore = new GraphStore(workspace, (path, settled) => {
    loads.push(path)
    queueMicrotask(() => {
      const outcome = run(path)
      const document = documentAt(files, path)
      if (outcome === "runs" && document.kind !== "workspace") store.receive(document)
      settled()
    })
  })
  return { store, loads }
}

describe("GraphStore", () => {
  it("loads a chunk once, however many views ask for its Symbols", async () => {
    const { store, loads } = storeOver()

    const [controller, seed, again] = await Promise.all([
      store.symbol(CONTROLLER),
      store.symbol(SEED),
      store.symbol(CONTROLLER),
    ])

    expect([controller?.id, seed?.id, again?.id]).toEqual([CONTROLLER, SEED, CONTROLLER])
    expect(loads).toEqual([graphChunkPath(0), graphChunkPath(2)])
    expect(store.loadedSymbol(INSERT)).toBeNull()
  })

  it("names the chunk of a Symbol by its file, and none for a file the workspace does not hold", () => {
    const { store } = storeOver()

    expect([
      store.chunkOf(INSERT),
      store.chunkOf("ts:src/elsewhere.ts#x"),
      store.chunkOf("not an id"),
    ]).toEqual([1, null, null])
  })

  it("answers null for a Symbol no chunk holds, without loading one", async () => {
    const { store, loads } = storeOver()

    expect(await store.symbol("ts:packages/db/src/repo.ts#Repo.gone")).toBeNull()
    expect(await store.symbol("ts:src/elsewhere.ts#x")).toBeNull()
    expect(loads).toEqual([graphChunkPath(1)])
  })

  it.each(["fails", "runs empty"] as const)(
    "rejects when the data file %s, and tries again when asked again",
    async (first) => {
      let attempts = 0
      const { store, loads } = storeOver(() => (attempts++ === 0 ? first : "runs"))

      await expect(store.chunk(1)).rejects.toThrow(`${graphChunkPath(1)} could not be loaded.`)
      await expect(store.chunk(1)).resolves.toMatchObject({ index: 1 })
      expect(loads).toEqual([graphChunkPath(1), graphChunkPath(1)])
    },
  )

  it("loads the id index once", async () => {
    const { store, loads } = storeOver()

    const [index] = await Promise.all([store.index(), store.index()])

    expect(index.ids).toContain(SEED)
    expect(loads).toEqual([GRAPH_INDEX_DATA])
  })
})
