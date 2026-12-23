import type { LanguageId } from "@aburi/types"
import { toNfc } from "./codepoints"
import type { DetectComponentsOptions } from "./component"
import { languageOfExtension } from "./language-extensions"
import { compareCodeUnit } from "./order"
import { CORE_IGNORE_PATTERNS } from "./scan/discover"
import { openGitignoreTree } from "./scan/gitignore"
import { languageDropMatcher } from "./scan/language-drops"
import { walk } from "./scan/walk"

const LANGUAGE_SCAN_DEPTH = 3

const LANGUAGE_MIN_FILES = 10

const LANGUAGE_MIN_SHARE = 0.05

/** What the census names for one Component root. */
export interface LanguageCensus {
  /** Sorted by id; every language the root holds where none reached the threshold. */
  readonly languages: LanguageId[]
  /** Whether a language reached the threshold, rather than the root being too small for one to. */
  readonly named: boolean
}

export async function countLanguagesPerRoot(
  workspaceRoot: string,
  roots: readonly string[],
  options: Pick<
    DetectComponentsOptions,
    "ignore" | "passesOverDirectory" | "languageDrops" | "respectGitignore"
  >,
): Promise<Map<string, LanguageCensus>> {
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
    passesOverDirectory: options.passesOverDirectory,
    deep: Math.max(...roots.map((root) => rootDepth(root) + LANGUAGE_SCAN_DEPTH)),
    gitignore,
  })

  const droppedByLanguage = languageDropMatcher(options.languageDrops ?? [])
  const counts = new Map<string, Map<LanguageId, number>>(roots.map((root) => [root, new Map()]))
  for (const file of files) {
    const language = languageOfExtension(file)
    if (language === null || droppedByLanguage(file)) continue
    if (gitignore !== null && (await gitignore.ignores(file))) continue
    const normalized = toNfc(file)
    for (const root of roots) {
      if (!withinRoot(root, normalized)) continue
      const perRoot = counts.get(root)
      if (perRoot !== undefined) perRoot.set(language, (perRoot.get(language) ?? 0) + 1)
    }
  }
  return new Map([...counts].map(([root, perRoot]) => [root, censusOf(perRoot)]))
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

// A Component too small for any language to reach the threshold names every language it holds:
// choosing one would leave the others' files unread, and the choice would flip as files are added.
function censusOf(counts: ReadonlyMap<LanguageId, number>): LanguageCensus {
  const total = [...counts.values()].reduce((a, b) => a + b, 0)
  const frequent = [...counts]
    .filter(([, count]) => isFrequentLanguage(count, total))
    .map(([language]) => language)
  if (frequent.length > 0) return { languages: frequent.sort(compareCodeUnit), named: true }
  return { languages: [...counts.keys()].sort(compareCodeUnit), named: false }
}

/** Whether `count` files of a language among `total` are enough for the census to name it. */
export function isFrequentLanguage(count: number, total: number): boolean {
  return count >= LANGUAGE_MIN_FILES && count / total >= LANGUAGE_MIN_SHARE
}
