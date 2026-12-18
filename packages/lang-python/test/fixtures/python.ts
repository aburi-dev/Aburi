import type { ScanResult } from "@aburi/core"
import {
  diffOfEditWith,
  type EditDiff,
  type PluginLineup,
  type ScanExtras,
  scanWith,
} from "@aburi/test-harness"
import {
  makeExtractionCtx,
  noopRegistry,
  recordingLogger,
  relativePath,
  type ScratchWorkspace,
} from "@aburi/test-support"
import type {
  BodyExtraction,
  CallCandidate,
  Config,
  IR,
  ParseResult,
  Rule,
  SymbolCandidate,
  VocabRegistry,
} from "@aburi/types"
import { expect } from "vitest"
import type { Node, Tree } from "web-tree-sitter"
import { extractSymbols, langPythonPlugin, parsePythonFile, walkBody } from "../../src/index"

export const DEFAULT_PATH = "pkg/a.py"

const PYTHON_ONLY: PluginLineup = { languages: [langPythonPlugin] }

export function parseSource(
  source: string,
  path: string = DEFAULT_PATH,
): Promise<ParseResult<Tree>> {
  return parsePythonFile({ path: relativePath(path), content: source })
}

export async function symbolsOf(
  source: string,
  path: string = DEFAULT_PATH,
): Promise<SymbolCandidate<Node>[]> {
  const { tree } = await parseSource(source, path)
  if (tree === null) throw new Error("the parse built no tree")
  return extractSymbols(tree, makeExtractionCtx(path, source))
}

/** The Symbol with this qualified name, or a failure naming the ones the fixture did produce. */
export async function symbolNamed(
  source: string,
  qname: string,
  path: string = DEFAULT_PATH,
): Promise<SymbolCandidate<Node>> {
  const symbols = await symbolsOf(source, path)
  const found = symbols.find((symbol) => symbol.id === `py:${path}#${qname}`)
  if (found === undefined) {
    throw new Error(`no Symbol ${qname}; have ${symbols.map((s) => s.id).join(", ")}`)
  }
  return found
}

/** What a walk of the Symbol with this qualified name found. */
export async function walkOf(
  source: string,
  qname: string,
  registry: VocabRegistry = noopRegistry,
): Promise<BodyExtraction> {
  const symbol = await symbolNamed(source, qname)
  return walkBody(symbol, { ...makeExtractionCtx(DEFAULT_PATH, source), registry, symbol })
}

export async function callsOf(source: string, qname: string): Promise<CallCandidate[]> {
  return (await walkOf(source, qname)).calls
}

export async function rulesOf(source: string, qname: string): Promise<Rule[]> {
  return (await walkOf(source, qname)).rules
}

/** The call whose target this is, or a failure naming the targets the walk did find. */
export async function callTo(
  source: string,
  qname: string,
  target: string,
): Promise<CallCandidate> {
  const calls = await callsOf(source, qname)
  const found = calls.find((call) => call.target === target)
  if (found === undefined) {
    throw new Error(`no call to ${target}; have ${calls.map((c) => c.target).join(", ")}`)
  }
  return found
}

/** Lines joined into one source, so a fixture can keep Python's indentation readable. */
export function py(...lines: string[]): string {
  return `${lines.join("\n")}\n`
}

export function scanPython(
  workspaceRoot: string,
  config: Config = {},
  extras: ScanExtras = {},
): Promise<ScanResult> {
  return scanWith(workspaceRoot, PYTHON_ONLY, config, extras)
}

/** The IR of a scan that warned about nothing, so a case cannot pass on a file it half read. */
export async function scanWithoutWarnings(workspaceRoot: string, config: Config = {}): Promise<IR> {
  const logger = recordingLogger()
  const { ir } = await scanPython(workspaceRoot, config, { logger })
  expect(logger.warnings).toEqual([])
  return ir
}

/** `diffOfEditWith` this plugin alone, where neither scan may warn. */
export async function editOf(
  workspace: ScratchWorkspace,
  file: string,
  before: string,
  after: string,
): Promise<EditDiff> {
  const logger = recordingLogger()
  const edit = await diffOfEditWith(workspace, PYTHON_ONLY, file, before, after, { logger })
  expect(logger.warnings).toEqual([])
  return edit
}

/** Each resolved call of a scan, as `caller -> callee` by Symbol id. */
export function callEdges(ir: IR): string[] {
  return ir.symbols
    .flatMap((symbol) =>
      symbol.calls.flatMap((call) =>
        call.resolved === null ? [] : [`${symbol.id} -> ${call.resolved}`],
      ),
    )
    .sort()
}
