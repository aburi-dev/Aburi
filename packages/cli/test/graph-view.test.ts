import { chmod, readFile, rename, rm, writeFile } from "node:fs/promises"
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
import {
  commitAll,
  errorFrom,
  initRepository,
  makeSymbol,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { DiffResult, IR } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"
import {
  CliError,
  DIFF_JSON_FILENAME,
  DIFF_MD_FILENAME,
  EXIT,
  GRAPH_DIRNAME,
  IR_JSON_FILENAME,
  runDiff,
  runDoctor,
  runInit,
  runScan,
  WORKSPACE_MD_FILENAME,
} from "../src"
import { pathExists } from "../src/fs-probe"
import { openGraphPage } from "./graph-page"
import { diffDocuments, documentWith } from "./ir-documents"
import { runCliIn } from "./run-cli"
import {
  defaultOutput,
  listTree,
  TYPESCRIPT,
  writeConfig,
  writeFileAt,
  writeIRs,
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
      { from: "ts:src/a.ts#alpha", lines: [1], callers: 0 },
    ])
    const view = (await graphDocument(workspace.root, GRAPH_WORKSPACE_DATA)) as GraphWorkspace
    expect(new Date(view.writtenAt ?? Number.NaN).toISOString()).toBe(view.writtenAt)
    expect(chunk.run).toBe(view.run)
  })

  it("puts the view of this scan in place of an earlier one, and leaves nothing of it", async () => {
    await writeAlphaWorkspace(workspace.root)
    await runScan({ cwd: workspace.root, graph: true })
    await writeFile(
      defaultOutput(workspace.root, GRAPH_DIRNAME, graphChunkPath(7)),
      "stale",
      "utf8",
    )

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
      absent: [{ id: "ts:src/a.ts#gone", change: { status: "removed" } }],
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

describe("--graph on the command line", () => {
  const page = () => defaultOutput(workspace.root, GRAPH_DIRNAME, GRAPH_INDEX_HTML)

  /** The arguments of a diff of two documents written into the workspace, one Symbol added. */
  async function diffArguments(): Promise<string[]> {
    const kept = makeSymbol({ id: "ts:src/a.ts#kept", name: "kept" })
    const added = makeSymbol({ id: "ts:src/b.ts#added", name: "added" })
    const paths = await writeIRs(
      workspace.root,
      documentWith({ symbols: [kept] }),
      documentWith({ symbols: [kept, added] }),
    )
    return ["diff", "--base", paths.base, "--head", paths.head, "--graph"]
  }

  it("writes the view of a diff, and prints the page's path after the report's", async () => {
    await writeAlphaWorkspace(workspace.root)

    const run = await runCliIn(workspace.root, await diffArguments())

    expect(run.code).toBe(0)
    expect(run.stdout).toContain(
      `→ ${defaultOutput(workspace.root, DIFF_MD_FILENAME)}\n→ ${page()}\n`,
    )
    expect(await pathExists(page())).toBe(true)
  })

  it.each([
    ["scan", async () => ["scan", "--graph"]],
    ["diff", diffArguments],
  ])("writes the view under aburi %s --quiet, and prints no path", async (_, argv) => {
    await writeAlphaWorkspace(workspace.root)

    const run = await runCliIn(workspace.root, [...(await argv()), "--quiet"])

    expect(run.code).toBe(0)
    expect(run.stdout).not.toContain("→")
    expect(await pathExists(page())).toBe(true)
  })

  it.each([
    ["json", IR_JSON_FILENAME, WORKSPACE_MD_FILENAME],
    ["md", WORKSPACE_MD_FILENAME, IR_JSON_FILENAME],
  ])("writes the view beside what aburi scan --format %s writes", async (format, written, left) => {
    await writeAlphaWorkspace(workspace.root)

    const run = await runCliIn(workspace.root, ["scan", "--graph", "--format", format])

    expect(run.code).toBe(0)
    expect(run.stdout).toContain(`→ ${page()}\n`)
    expect(await pathExists(defaultOutput(workspace.root, written))).toBe(true)
    expect(await pathExists(defaultOutput(workspace.root, left))).toBe(false)
  })

  it.each([
    ["json", DIFF_JSON_FILENAME, DIFF_MD_FILENAME],
    ["md", DIFF_MD_FILENAME, DIFF_JSON_FILENAME],
  ])("writes the view beside what aburi diff --format %s writes", async (format, written, left) => {
    await writeAlphaWorkspace(workspace.root)

    const run = await runCliIn(workspace.root, [...(await diffArguments()), "--format", format])

    expect(run.code).toBe(0)
    expect(await pathExists(page())).toBe(true)
    expect(await pathExists(defaultOutput(workspace.root, written))).toBe(true)
    expect(await pathExists(defaultOutput(workspace.root, left))).toBe(false)
  })
})

async function writeReportsWorkspace(root: string): Promise<void> {
  await writeAlphaWorkspace(root)
  await writeConfig(root, { ...TYPESCRIPT, output: { dir: "reports" } })
}

/** Writes the view of the workspace at `root`, and moves it out of the output directory's `graph/`. */
async function publishGraphView(root: string): Promise<void> {
  await runScan({ cwd: root, graph: true, outputDir: "reports" })
  await rename(resolve(root, "reports", GRAPH_DIRNAME), resolve(root, "site"))
}

async function scannedIds(irPath: string): Promise<string[]> {
  const ir = JSON.parse(await readFile(irPath, "utf8")) as IR
  return ir.symbols.map(({ id }) => id).sort()
}

async function changeStatuses(diffPath: string): Promise<string[]> {
  const diff = JSON.parse(await readFile(diffPath, "utf8")) as DiffResult
  return diff.symbols.map((change) => change.status)
}

const ALPHA_IDS = ["ts:src/a.ts#alpha", "ts:src/a.ts#beta"]

describe("a graph/ Aburi did not write", () => {
  const theirs = [
    ["a directory of the workspace's source", "graph/my-source.ts", "export const mine = 1\n"],
    ["a page of the workspace's own", "graph/index.html", "<!doctype html>\n<title>Ours</title>\n"],
    ["a file", "graph", "not a directory\n"],
  ] as const

  it.each(theirs)(
    "is kept, and aburi scan --graph refused before it scans: %s",
    async (_, path, contents) => {
      await writeAlphaWorkspace(workspace.root)
      await writeFileAt(workspace.root, path, contents)

      const run = await runCliIn(workspace.root, ["scan", "--output-dir", ".", "--graph"])

      expect(run.code).toBe(EXIT.INPUT_ERROR)
      expect(run.stderr).toContain(
        `aburi scan could not write the graph view to ${resolve(workspace.root, GRAPH_DIRNAME)}: ${resolve(workspace.root, GRAPH_DIRNAME)} is not a graph view Aburi wrote`,
      )
      expect(await readFile(resolve(workspace.root, path), "utf8")).toBe(contents)
      expect(await pathExists(resolve(workspace.root, IR_JSON_FILENAME))).toBe(false)
    },
  )

  it.each(theirs)(
    "is kept, and aburi diff --graph refused before it reads either side or removes a report: %s",
    async (_, path, contents) => {
      await writeFileAt(workspace.root, path, contents)
      await writeFileAt(workspace.root, DIFF_MD_FILENAME, "an earlier report\n")

      const run = await runCliIn(workspace.root, [
        "diff",
        "--base",
        "missing.json",
        "--head",
        "also-missing.json",
        "--output-dir",
        ".",
        "--graph",
      ])

      expect(run.code).toBe(EXIT.INPUT_ERROR)
      expect(run.stderr).toContain(
        `aburi diff could not write the graph view to ${resolve(workspace.root, GRAPH_DIRNAME)}`,
      )
      expect(run.stderr).not.toContain("missing.json")
      expect(await readFile(resolve(workspace.root, path), "utf8")).toBe(contents)
      expect(await pathExists(resolve(workspace.root, DIFF_MD_FILENAME))).toBe(true)
    },
  )

  it("is scanned as the workspace's source", async () => {
    await writeAlphaWorkspace(workspace.root)
    await writeFileAt(workspace.root, "graph/my-source.ts", "export const mine = 1\n")

    await runScan({ cwd: workspace.root, outputDir: "." })

    expect(await scannedIds(resolve(workspace.root, IR_JSON_FILENAME))).toEqual([
      "ts:graph/my-source.ts#mine",
      ...ALPHA_IDS,
    ])
  })
})

describe("a graph view in the workspace", () => {
  it.each([
    ["the scan's own output directory", "reports", "reports"],
    ["an output directory an earlier run was given", "reports", ".aburi"],
    ["a directory at any depth", "apps/web/.aburi-old", ".aburi"],
  ])("is passed over under %s, as is one still being written", async (_, written, outputDir) => {
    await writeAlphaWorkspace(workspace.root)
    await runScan({ cwd: workspace.root, graph: true, outputDir: written })
    await writeFileAt(
      workspace.root,
      `${written}/.${GRAPH_DIRNAME}.left-by-a-run-that-stopped.partial/viewer.js`,
      "export function stray() {}\n",
    )

    const report = await runScan({ cwd: workspace.root, outputDir })

    expect(await scannedIds(report.irPath ?? "")).toEqual(ALPHA_IDS)
  })

  it("is passed over where it was published under another name", async () => {
    await writeAlphaWorkspace(workspace.root)
    await publishGraphView(workspace.root)

    const report = await runScan({ cwd: workspace.root })

    expect(await scannedIds(report.irPath ?? "")).toEqual(ALPHA_IDS)
  })

  it("leaves in a directory of the workspace's own that holds a page and a viewer.js", async () => {
    await writeAlphaWorkspace(workspace.root)
    await writeFileAt(workspace.root, "web/index.html", "<!doctype html><title>Ours</title>\n")
    await writeFileAt(workspace.root, "web/viewer.js", "export function view() {}\n")

    const report = await runScan({ cwd: workspace.root })

    expect(await scannedIds(report.irPath ?? "")).toEqual([...ALPHA_IDS, "ts:web/viewer.js#view"])
  })

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "is read as source where its page cannot be read, with one warning that names it",
    async () => {
      await writeAlphaWorkspace(workspace.root)
      await writeFileAt(workspace.root, "web/index.html", "")
      await writeFileAt(workspace.root, "web/viewer.js", "export function view() {}\n")
      const page = resolve(workspace.root, "web/index.html")
      await chmod(page, 0o000)
      const log: string[] = []

      const report = await runScan({ cwd: workspace.root, log: (line) => log.push(line) })

      expect(await scannedIds(report.irPath ?? "")).toEqual([...ALPHA_IDS, "ts:web/viewer.js#view"])
      expect(log).toEqual([
        expect.stringMatching(/^warn: .* could not be read to tell whether .* EACCES/),
      ])
      expect(log[0]).toContain(page)
    },
  )

  describe("written to a workspace of Python alone", () => {
    beforeEach(async () => {
      await writeFileAt(workspace.root, "main.py", "def main():\n    return 1\n")
      await writeConfig(workspace.root, { languages: ["lang-python"] })
      await runScan({ cwd: workspace.root, graph: true, outputDir: "reports" })
    })

    it("gives its Component no JavaScript", async () => {
      const report = await runScan({ cwd: workspace.root })

      const ir = JSON.parse(await readFile(report.irPath ?? "", "utf8")) as IR
      expect(ir.components.map((component) => component.languages)).toEqual([["py"]])
    })

    it("puts no JavaScript in the config init writes", async () => {
      const report = await runInit({ cwd: workspace.root, force: true })

      expect(report.detectedLanguages).toEqual(["py"])
    })
  })

  describe("written outside every Component", () => {
    beforeEach(async () => {
      await writeFileAt(workspace.root, "pnpm-workspace.yaml", 'packages: ["services/*"]\n')
      await writeFileAt(workspace.root, "services/api/package.json", '{ "name": "api" }\n')
      await writeFileAt(workspace.root, "services/api/main.py", "def main():\n    return 1\n")
      await writeConfig(workspace.root, {
        languages: ["lang-python"],
        components: [{ id: "api", name: "API", roots: ["services/api"], languages: ["py"] }],
      })
      await runScan({ cwd: workspace.root, graph: true, outputDir: "reports" })
      for (let chunk = 0; chunk < 12; chunk++) {
        await writeFileAt(workspace.root, `reports/${GRAPH_DIRNAME}/more-${chunk}.js`, "void 0\n")
      }
    })

    it("is no JavaScript that init says no component holds", async () => {
      const report = await runInit({ cwd: workspace.root, force: true })

      expect(report).toMatchObject({ detectedLanguages: ["py"], outsideLanguages: [] })
    })

    it("is no JavaScript that doctor says no plugin reads", async () => {
      const { results } = await runDoctor({ cwd: workspace.root })

      expect(results.filter(({ check }) => check === "languages")).toEqual([
        expect.objectContaining({ status: "pass" }),
      ])
    })
  })

  describe.each<[string, (root: string) => Promise<void>, (root: string) => Promise<void>]>([
    [
      "the output directory",
      writeReportsWorkspace,
      async (root) => {
        await runScan({ cwd: root, graph: true })
      },
    ],
    [
      "another output directory",
      writeAlphaWorkspace,
      async (root) => {
        await runScan({ cwd: root, graph: true, outputDir: "reports" })
      },
    ],
    ["another name", writeAlphaWorkspace, publishGraphView],
  ])("standing under %s", (_, writeWorkspace, writeView) => {
    beforeEach(async () => {
      await initRepository(workspace.root)
      await writeWorkspace(workspace.root)
    })

    async function changesAgainstHead(failOn: string) {
      const { triggered, diffJsonPath } = await runDiff({
        cwd: workspace.root,
        refSpec: "HEAD..HEAD",
        failOn,
        warn: () => {},
      })
      return { triggered, statuses: await changeStatuses(diffJsonPath ?? "") }
    }

    it("adds nothing to a diff of the working tree against the commit it holds", async () => {
      await commitAll(workspace.root)
      await writeView(workspace.root)

      expect(await changesAgainstHead("added")).toEqual({ triggered: null, statuses: [] })
    })

    it("is passed over by a base revision that holds one", async () => {
      await writeView(workspace.root)
      await commitAll(workspace.root)

      expect(await changesAgainstHead("removed")).toEqual({ triggered: null, statuses: [] })
    })
  })
})

describe("the page a run writes, opened as a browser opens it", () => {
  it("shows the Components, and a Symbol's callers from the chunk that holds it", async () => {
    await writeAlphaWorkspace(workspace.root)
    await runScan({ cwd: workspace.root, graph: true })
    const page = await openGraphPage(defaultOutput(workspace.root, GRAPH_DIRNAME))

    try {
      expect(page.texts("tbody tr td:first-child")).toEqual(["graph-fixture"])

      page.window.location.hash = `#/symbol/${encodeURIComponent("ts:src/a.ts#beta")}`
      await page.window.happyDOM.waitUntilComplete()

      expect(page.texts("h1")).toEqual(["beta"])
      expect(page.texts(".columns ul.tree > li a")).toContain("alpha")
    } finally {
      await page.close()
    }
  })

  it.each([GRAPH_VIEWER_SCRIPT, GRAPH_WORKSPACE_DATA])(
    "says in place of the view that %s could not be loaded",
    async (missing) => {
      await writeAlphaWorkspace(workspace.root)
      await runScan({ cwd: workspace.root, graph: true })
      await rm(defaultOutput(workspace.root, GRAPH_DIRNAME, missing))

      const page = await openGraphPage(defaultOutput(workspace.root, GRAPH_DIRNAME))

      try {
        expect(page.texts("#view")).toEqual([`${missing} could not be loaded.`])
      } finally {
        await page.close()
      }
    },
  )
})
