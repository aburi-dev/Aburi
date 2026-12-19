import { resolve } from "node:path"

export const DIFF_JSON_FILENAME = "diff.json"
export const DIFF_MD_FILENAME = "diff.md"
export const DIFF_FULL_MD_FILENAME = "diff.full.md"
export const ANNOTATIONS_JSON_FILENAME = "annotations.json"
export const IR_JSON_FILENAME = "aburi.ir.json"
export const WORKSPACE_MD_FILENAME = "workspace.md"
export const COMPONENTS_DIRNAME = "components"
export const CACHE_DIRNAME = "cache"
export const GRAPH_DIRNAME = "graph"

export const DEFAULT_OUTPUT_DIRNAME = ".aburi"

/** Lets the run that creates the directory leave `git status` clean, without an entry in the user's .gitignore. */
export const OUTPUT_DIR_GITIGNORE =
  "# Written by aburi: everything in this directory is generated.\n*\n"

export const OUTPUT_DIR_SOURCES = "--output-dir (or output.dir in the config)"

/** Where a command that writes into `outputDir` keeps its scans' extraction cache. */
export function extractionCacheDir(outputDir: string): string {
  return resolve(outputDir, CACHE_DIRNAME, "extraction")
}

export function resolveOutputDir(
  cwd: string,
  flag: string | undefined,
  configured?: string,
): string {
  return resolve(cwd, flag ?? configured ?? DEFAULT_OUTPUT_DIRNAME)
}
