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
import { langRustPlugin } from "../../src/index"

export const DEFAULT_PATH = "src/lib.rs"

const RUST_ONLY: PluginLineup = { languages: [langRustPlugin] }

type RustFixtures = LanguageFixtures<Tree, Node>

const RUST: RustFixtures = languageFixtures(langRustPlugin, DEFAULT_PATH)

export const parseSource: RustFixtures["parse"] = RUST.parse
export const symbolsOf: RustFixtures["symbolsOf"] = RUST.symbolsOf
export const symbolNamed: RustFixtures["symbolNamed"] = RUST.symbolNamed
export const walkOf: RustFixtures["walkOf"] = RUST.walkOf
export const callsOf: RustFixtures["callsOf"] = RUST.callsOf
export const rulesOf: RustFixtures["rulesOf"] = RUST.rulesOf
export const callTo: RustFixtures["callTo"] = RUST.callTo

/** Lines joined into one file, so a fixture reads as the code it holds. */
export function rust(...lines: string[]): string {
  return `${lines.join("\n")}\n`
}

export function scanWithoutWarnings(workspaceRoot: string, config: Config = {}): Promise<IR> {
  return scanLineupWithoutWarnings(workspaceRoot, RUST_ONLY, config)
}

export function editOf(
  workspace: ScratchWorkspace,
  file: string,
  before: string,
  after: string,
): Promise<EditDiff> {
  return editWithoutWarnings(workspace, RUST_ONLY, file, before, after)
}
