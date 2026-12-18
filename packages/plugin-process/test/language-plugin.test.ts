import { fileURLToPath } from "node:url"
import { detectManagers, makeLanguageId, makeSymbolId, serializeCanonical } from "@aburi/core"
import { scanWith } from "@aburi/test-harness"
import { NO_LANGUAGE_CAPABILITIES, useScratchWorkspace } from "@aburi/test-support"
import {
  type DetectedWorkspace,
  type LanguagePlugin,
  type ParseResult,
  PLUGIN_SCHEMA_URL,
  type SymbolCandidate,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { createPluginProcess, type PluginProcess } from "../src"
import { isRunning } from "./processes"

const TOY_PARSER = fileURLToPath(new URL("./fixtures/toy-parser.mjs", import.meta.url))

interface ToyFunction {
  name: string
  startLine: number
  endLine: number
  text: string
  calls: { target: string; line: number }[]
}

interface ToyTree {
  pid: number
  functions: ToyFunction[]
}

/**
 * A language plugin whose parser is another process, as one for Python or Go would be. `detectors`
 * holds the process each workspace detection asked.
 */
function toyLanguage(): {
  plugin: LanguagePlugin<ToyTree, ToyFunction>
  trees: ToyTree[]
  detectors: number[]
} {
  const trees: ToyTree[] = []
  const detectors: number[] = []
  let parser: PluginProcess | null = null
  const plugin: LanguagePlugin<ToyTree, ToyFunction> = {
    manifest: {
      $schema: PLUGIN_SCHEMA_URL,
      name: "lang-toy",
      version: "0.0.0",
      type: "lang",
      languageId: makeLanguageId("toy"),
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: [],
        frameworks: [],
        workspaceDetectors: [{ tool: "toy", markers: ["toy.workspace"] }],
      },
    },
    fileExtensions: [".toy"],
    capabilities: NO_LANGUAGE_CAPABILITIES,
    async detectWorkspaces(ctx) {
      const detector = createPluginProcess({
        command: process.execPath,
        args: [TOY_PARSER],
        cwd: ctx.workspaceRoot,
      })
      try {
        const { pid, workspaces } = (await detector.request("detectWorkspaces", ctx)) as {
          pid: number
          workspaces: DetectedWorkspace[]
        }
        detectors.push(pid)
        return workspaces
      } finally {
        await detector.close()
      }
    },
    async init(ctx) {
      parser = createPluginProcess({
        command: process.execPath,
        args: [TOY_PARSER],
        cwd: ctx.workspaceRoot,
        onStart: (started) => started.request("initialize", { workspaceRoot: ctx.workspaceRoot }),
      })
      await parser.start()
    },
    async cleanup() {
      await parser?.close()
    },
    async parseFile(file): Promise<ParseResult<ToyTree>> {
      if (parser === null) throw new Error("lang-toy parsed a file before init")
      const tree = (await parser.request("parse", file)) as ToyTree
      trees.push(tree)
      return { tree, errors: [], imports: [] }
    },
    extractSymbols: (tree, ctx): SymbolCandidate<ToyFunction>[] =>
      tree.functions.map((fn) => ({
        id: makeSymbolId({ language: "toy", file: ctx.file.path, qualifiedName: fn.name }),
        kind: "function",
        extKind: null,
        name: fn.name,
        visibility: "public",
        decorators: [],
        signature: null,
        source: {
          file: ctx.file.path,
          startLine: fn.startLine,
          endLine: fn.endLine,
          startColumn: null,
          endColumn: null,
        },
        derivedBy: [],
        bodyNode: fn,
        fullNode: fn,
      })),
    walkBody: (symbol) => ({
      rules: [],
      calls: (symbol.bodyNode?.calls ?? []).map(({ target, line }) => ({
        target,
        line,
        argumentCount: 0,
        inAwait: false,
        inNew: false,
        literalArgs: [],
      })),
    }),
    normalizeAst: (symbol) => symbol.fullNode.text,
  }
  return { plugin, trees, detectors }
}

const workspace = useScratchWorkspace("plugin-process-language")

describe("a language plugin whose parser is another process", () => {
  it("scans on one parser process, ends it with the scan, and scans the same again", async () => {
    await workspace.writeSource("a.toy", "def create\n  call validate\ndef validate\n")
    await workspace.writeSource("b.toy", "def render\n  call create\n")
    const toy = toyLanguage()

    const first = await scanWith(workspace.root, { languages: [toy.plugin] })
    const second = await scanWith(workspace.root, { languages: [toy.plugin] })

    expect(first.ir.symbols.map((symbol) => symbol.id)).toEqual([
      "toy:a.toy#create",
      "toy:a.toy#validate",
      "toy:b.toy#render",
    ])
    expect(first.ir.symbols[0]?.calls.map((call) => call.target)).toEqual(["validate"])
    expect(serializeCanonical(second.ir)).toBe(serializeCanonical(first.ir))
    const [firstScan, secondScan] = [toy.trees.slice(0, 2), toy.trees.slice(2)]
    expect(new Set(firstScan.map((tree) => tree.pid)).size).toBe(1)
    expect(secondScan[0]?.pid).not.toBe(firstScan[0]?.pid)
    expect(toy.trees.map((tree) => isRunning(tree.pid))).toEqual([false, false, false, false])
  })

  it("withdraws the file its parser dies on and extracts the next on a new process, set up as the first was", async () => {
    await workspace.writeSource("a.toy", "def create\n")
    await workspace.writeSource("b.toy", "def broken\n!crash\n")
    await workspace.writeSource("c.toy", "def render\n")
    const toy = toyLanguage()

    const result = await scanWith(workspace.root, { languages: [toy.plugin] })

    expect(result.ir.symbols.map((symbol) => symbol.id)).toEqual([
      "toy:a.toy#create",
      "toy:c.toy#render",
    ])
    expect(result.extractionFailures).toEqual([
      {
        file: "b.toy",
        code: "exited",
        message: `${process.execPath} ${TOY_PARSER} exited with code 70`,
      },
    ])
    expect(toy.trees[1]?.pid).not.toBe(toy.trees[0]?.pid)
  })
})

describe("a language plugin whose workspace detector asks a process of its own", () => {
  it("answers with what the process read, the process ended by the time detection returns", async () => {
    await workspace.writeSource("toy.workspace", "member libs/core\nmember apps/web\n")
    const toy = toyLanguage()

    const { managers, workspaces } = await detectManagers(workspace.root, {
      languages: [toy.plugin],
    })

    expect(managers).toEqual([{ tool: "toy", roots: ["apps/web", "libs/core"] }])
    expect(workspaces.map((candidate) => candidate.relativeRoot)).toEqual(["apps/web", "libs/core"])
    expect(toy.detectors).toHaveLength(1)
    expect(toy.detectors.map(isRunning)).toEqual([false])
  })

  it("starts no process for a workspace root without its marker", async () => {
    await workspace.writeSource("a.toy", "def create\n")
    const toy = toyLanguage()

    const { managers } = await detectManagers(workspace.root, { languages: [toy.plugin] })

    expect([managers, toy.detectors]).toEqual([[], []])
  })
})
