import { mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  GRAPH_INDEX_DATA,
  GRAPH_INDEX_HTML,
  GRAPH_VIEWER_SCRIPT,
  GRAPH_WORKSPACE_DATA,
  type GraphChunk,
  type GraphWorkspace,
  graphChunkPath,
  graphDocumentOf,
} from "@aburi/graph-view"
import { errorFrom, makeSymbol, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { CliError, GRAPH_DIRNAME, runDiff, runScan } from "../src"
import { pathExists } from "../src/fs-probe"
import { writeOutputDirectory } from "../src/output-file"
import { diffDocuments, documentWith } from "./ir-documents"
import { runCliIn } from "./run-cli"
import {
  defaultOutput,
  listTree,
  TYPESCRIPT,
  writeConfig,
  writeFileAt,
  writePackageJson,
} from "./workspace"

const workspace = useScratchWorkspace("graph-view")

async function graphDocument(root: string, path: string) {
  return graphDocumentOf(await readFile(defaultOutput(root, GRAPH_DIRNAME, path), "utf8"))
}

async function writeAlphaWorkspace(root: string): Promise<void> {
  await writePackageJson(root, { name: "graph-fixture", private: true })
  await writeConfig(root, TYPESCRIPT)
  await writeFileAt(
    root,
    "src/a.ts",
    "export function alpha() { return beta() }\nexport function beta() { return 1 }\n",
  )
}

describe("aburi scan --graph", () => {
  it("writes the page, the viewer and the data files under graph/, and prints the page's path", async () => {
    await writeAlphaWorkspace(workspace.root)

    const run = await runCliIn(workspace.root, ["scan", "--graph"])

    const page = defaultOutput(workspace.root, GRAPH_DIRNAME, GRAPH_INDEX_HTML)
    expect(run.code).toBe(0)
    expect(run.stdout).toContain(`→ ${page}\n`)
    expect(await listTree(defaultOutput(workspace.root, GRAPH_DIRNAME))).toEqual([
      "data",
      "data/chunks",
      graphChunkPath(0),
      GRAPH_INDEX_DATA,
      GRAPH_WORKSPACE_DATA,
      GRAPH_INDEX_HTML,
      GRAPH_VIEWER_SCRIPT,
    ])
    const chunk = (await graphDocument(workspace.root, graphChunkPath(0))) as GraphChunk
    expect(chunk.symbols.find(({ name }) => name === "beta")?.callers).toEqual([
      { from: "ts:src/a.ts#alpha", lines: [1] },
    ])
    expect(
      await readFile(defaultOutput(workspace.root, GRAPH_DIRNAME, GRAPH_VIEWER_SCRIPT), "utf8"),
    ).not.toBe("")
  })

  it("puts the view of this scan in place of an earlier one, and leaves nothing of it", async () => {
    await writeAlphaWorkspace(workspace.root)
    const stale = defaultOutput(workspace.root, GRAPH_DIRNAME, graphChunkPath(7))
    await mkdir(resolve(stale, ".."), { recursive: true })
    await writeFile(stale, "stale", "utf8")

    const report = await runScan({ cwd: workspace.root, graph: true })

    expect(report.graphPath).toBe(defaultOutput(workspace.root, GRAPH_DIRNAME, GRAPH_INDEX_HTML))
    expect(await listTree(defaultOutput(workspace.root, GRAPH_DIRNAME, "data/chunks"))).toEqual([
      "0.js",
    ])
  })

  it("leaves an earlier view as it was when not asked for one", async () => {
    await writeAlphaWorkspace(workspace.root)
    await runScan({ cwd: workspace.root, graph: true })
    const earlier = await graphDocument(workspace.root, GRAPH_WORKSPACE_DATA)

    const report = await runScan({ cwd: workspace.root })

    expect(report.graphPath).toBeNull()
    expect(await graphDocument(workspace.root, GRAPH_WORKSPACE_DATA)).toEqual(earlier)
  })
})

describe("aburi diff --graph", () => {
  it("writes the view of the head, with what changed laid over it", async () => {
    const kept = makeSymbol({ id: "ts:src/a.ts#kept", name: "kept" })
    const gone = makeSymbol({ id: "ts:src/a.ts#gone", name: "gone" })
    const added = makeSymbol({ id: "ts:src/b.ts#added", name: "added" })

    const { report } = await diffDocuments(
      workspace.root,
      documentWith({ symbols: [kept, gone] }),
      documentWith({ symbols: [kept, added] }),
      { graph: true },
    )

    expect(report.graphPath).toBe(defaultOutput(workspace.root, GRAPH_DIRNAME, GRAPH_INDEX_HTML))
    const view = (await graphDocument(workspace.root, GRAPH_WORKSPACE_DATA)) as GraphWorkspace
    expect(view.changes).toMatchObject({
      counts: { added: 1, removed: 1 },
      removed: [{ id: "ts:src/a.ts#gone" }],
    })
    const chunk = (await graphDocument(workspace.root, graphChunkPath(0))) as GraphChunk
    expect(chunk.symbols.map(({ id, change }) => [id, change?.status ?? null])).toEqual([
      ["ts:src/a.ts#kept", null],
      ["ts:src/b.ts#added", "added"],
    ])
  })

  it("removes an earlier view before it starts, so a run that stops leaves none", async () => {
    await writeAlphaWorkspace(workspace.root)
    await runScan({ cwd: workspace.root, graph: true })

    await errorFrom(CliError, () =>
      runDiff({
        cwd: workspace.root,
        base: "missing.json",
        head: "also-missing.json",
        graph: true,
      }),
    )

    expect(await pathExists(defaultOutput(workspace.root, GRAPH_DIRNAME))).toBe(false)
  })

  it("leaves an earlier view as it was when not asked for one", async () => {
    await writeAlphaWorkspace(workspace.root)
    await runScan({ cwd: workspace.root, graph: true })
    const kept = makeSymbol({ id: "ts:src/a.ts#kept", name: "kept" })

    const { report } = await diffDocuments(
      workspace.root,
      documentWith({ symbols: [kept] }),
      documentWith({ symbols: [kept] }),
    )

    expect(report.graphPath).toBeNull()
    expect(await pathExists(defaultOutput(workspace.root, GRAPH_DIRNAME, GRAPH_INDEX_HTML))).toBe(
      true,
    )
  })
})

describe("a directory of outputs, written whole", () => {
  const output = () => ({
    command: "scan" as const,
    artefact: "the graph view",
    path: resolve(workspace.root, "graph"),
  })

  async function writeEarlierView(): Promise<void> {
    await writeOutputDirectory(output(), [{ path: "index.html", contents: "earlier" }])
  }

  it("keeps the earlier directory, and no half-written one, when a file cannot be written", async () => {
    await writeEarlierView()

    const error = await errorFrom(CliError, () =>
      writeOutputDirectory(output(), [
        { path: "data", contents: "a file" },
        { path: "data/chunks/0.js", contents: "under the file" },
      ]),
    )

    expect(error.message).toMatch(/^aburi scan could not write the graph view to .*graph: /)
    expect(await listTree(workspace.root)).toEqual(["graph", "graph/index.html"])
  })

  it("rethrows what the files throw as it is, keeping the earlier directory", async () => {
    await writeEarlierView()
    const failure = new Error("projection failed")
    function* files() {
      yield { path: "index.html", contents: "later" }
      throw failure
    }

    await expect(writeOutputDirectory(output(), files())).rejects.toBe(failure)
    expect(await readFile(resolve(workspace.root, "graph/index.html"), "utf8")).toBe("earlier")
    expect(await listTree(workspace.root)).toEqual(["graph", "graph/index.html"])
  })
})
