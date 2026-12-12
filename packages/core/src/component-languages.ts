import type { LanguageId } from "@aburi/types"
import { toNfc } from "./codepoints"
import type { DetectComponentsOptions } from "./component"
import { languageOfExtension } from "./language-extensions"
import { compareCodeUnit } from "./order"
import { CORE_IGNORE_PATTERNS } from "./scan/discover"
import { openGitignoreTree } from "./scan/gitignore"
import { walk } from "./scan/walk"

const LANGUAGE_SCAN_DEPTH = 3

const LANGUAGE_MIN_FILES = 10

const LANGUAGE_MIN_SHARE = 0.05

export async function countLanguagesPerRoot(
  workspaceRoot: string,
  roots: readonly string[],
  options: Pick<DetectComponentsOptions, "ignore" | "respectGitignore">,
): Promise<Map<string, LanguageId[]>> {
  const gitignore = (options.respectGitignore ?? true) ? openGitignoreTree(workspaceRoot) : null
  const files = await walk(["**/*"], {
    cwd: workspaceRoot,
    ignore: [...CORE_IGNORE_PATTERNS, ...(options.ignore ?? [])],
    onlyFiles: true,
    // The census walks what discovery walks: a file only one of them reads would put a language in
    // `languages` that no scanned file has, or leave out one that a scanned file has.
    dot: true,
    followSymbolicLinks: false,
    skipNestedCheckouts: true,
    deep: Math.max(...roots.map((root) => rootDepth(root) + LANGUAGE_SCAN_DEPTH)),
    gitignore,
  })

  const counts = new Map<string, Map<LanguageId, number>>(roots.map((root) => [root, new Map()]))
  for (const file of files) {
    const language = languageOfExtension(file)
    if (language === null) continue
    if (gitignore !== null && (await gitignore.ignores(file))) continue
    const normalized = toNfc(file)
    for (const root of roots) {
      if (!withinRoot(root, normalized)) continue
      const perRoot = counts.get(root)
      if (perRoot !== undefined) perRoot.set(language, (perRoot.get(language) ?? 0) + 1)
    }
  }
  return new Map([...counts].map(([root, perRoot]) => [root, frequentLanguages(perRoot)]))
}

function rootDepth(root: string): number {
  return root === "." ? 0 : root.split("/").length
}

function withinRoot(root: string, file: string): boolean {
  if (root === ".") return directoryLevels(file) <= LANGUAGE_SCAN_DEPTH
  if (!file.startsWith(`${root}/`)) return false
  return directoryLevels(file.slice(root.length + 1)) <= LANGUAGE_SCAN_DEPTH
}

function directoryLevels(file: string): number {
  return file.split("/").length - 1
}

// A Component too small for any language to reach the threshold is still written in something:
// its most frequent language, the first by id among equals.
function frequentLanguages(counts: ReadonlyMap<LanguageId, number>): LanguageId[] {
  const total = [...counts.values()].reduce((a, b) => a + b, 0)
  if (total === 0) return []
  const out: LanguageId[] = []
  for (const [lang, count] of counts) {
    if (isFrequentLanguage(count, total)) out.push(lang)
  }
  if (out.length > 0) return out.sort(compareCodeUnit)
  const [mostFrequent] = [...counts].sort(([a, x], [b, y]) => y - x || compareCodeUnit(a, b))
  return mostFrequent === undefined ? [] : [mostFrequent[0]]
}

/** Whether `count` files of a language among `total` are enough for the census to name it. */
export function isFrequentLanguage(count: number, total: number): boolean {
  return count >= LANGUAGE_MIN_FILES && count / total >= LANGUAGE_MIN_SHARE
}
