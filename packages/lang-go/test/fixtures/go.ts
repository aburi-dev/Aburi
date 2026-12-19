import {
  type EditDiff,
  editWithoutWarnings,
  type LanguageFixtures,
  languageFixtures,
  type PluginLineup,
  scanWithoutWarnings as scanLineupWithoutWarnings,
} from "@aburi/test-harness"
import type { ScratchWorkspace } from "@aburi/test-support"
import type { Config, IR } from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { langGoPlugin } from "../../src/index"

export const DEFAULT_PATH = "pkg/a.go"

const GO_ONLY: PluginLineup = { languages: [langGoPlugin] }

type GoFixtures = LanguageFixtures<Tree, Node>

const GO: GoFixtures = languageFixtures(langGoPlugin, DEFAULT_PATH)

export const parseSource: GoFixtures["parse"] = GO.parse
export const symbolsOf: GoFixtures["symbolsOf"] = GO.symbolsOf
export const symbolNamed: GoFixtures["symbolNamed"] = GO.symbolNamed
export const walkOf: GoFixtures["walkOf"] = GO.walkOf
export const callsOf: GoFixtures["callsOf"] = GO.callsOf
export const rulesOf: GoFixtures["rulesOf"] = GO.rulesOf
export const callTo: GoFixtures["callTo"] = GO.callTo

/** Lines joined into one file of package `pkg`, so a fixture writes only its declarations. */
export function go(...lines: string[]): string {
  return `package pkg\n\n${lines.join("\n")}\n`
}

export function scanWithoutWarnings(workspaceRoot: string, config: Config = {}): Promise<IR> {
  return scanLineupWithoutWarnings(workspaceRoot, GO_ONLY, config)
}

export function editOf(
  workspace: ScratchWorkspace,
  file: string,
  before: string,
  after: string,
): Promise<EditDiff> {
  return editWithoutWarnings(workspace, GO_ONLY, file, before, after)
}
