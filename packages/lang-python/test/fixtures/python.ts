import type { ScanResult } from "@aburi/core"
import {
  type EditDiff,
  editWithoutWarnings,
  type LanguageFixtures,
  languageFixtures,
  type PluginLineup,
  type ScanExtras,
  scanWithoutWarnings as scanLineupWithoutWarnings,
  scanWith,
} from "@aburi/test-harness"
import type { ScratchWorkspace } from "@aburi/test-support"
import type { Config, IR } from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { langPythonPlugin } from "../../src/index"

export const DEFAULT_PATH = "pkg/a.py"

const PYTHON_ONLY: PluginLineup = { languages: [langPythonPlugin] }

type PythonFixtures = LanguageFixtures<Tree, Node>

const PYTHON: PythonFixtures = languageFixtures(langPythonPlugin, DEFAULT_PATH)

export const parseSource: PythonFixtures["parse"] = PYTHON.parse
export const symbolsOf: PythonFixtures["symbolsOf"] = PYTHON.symbolsOf
export const symbolNamed: PythonFixtures["symbolNamed"] = PYTHON.symbolNamed
export const walkOf: PythonFixtures["walkOf"] = PYTHON.walkOf
export const callsOf: PythonFixtures["callsOf"] = PYTHON.callsOf
export const rulesOf: PythonFixtures["rulesOf"] = PYTHON.rulesOf
export const callTo: PythonFixtures["callTo"] = PYTHON.callTo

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

export function scanWithoutWarnings(workspaceRoot: string, config: Config = {}): Promise<IR> {
  return scanLineupWithoutWarnings(workspaceRoot, PYTHON_ONLY, config)
}

export function editOf(
  workspace: ScratchWorkspace,
  file: string,
  before: string,
  after: string,
): Promise<EditDiff> {
  return editWithoutWarnings(workspace, PYTHON_ONLY, file, before, after)
}
