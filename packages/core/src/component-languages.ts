import type { Component, LanguageId } from "@aburi/types"
import { toNfc } from "./codepoints"
import type { DetectComponentsOptions } from "./component"
import { languageOfExtension } from "./language-extensions"
import { compareBy, compareCodeUnit } from "./order"
import { buildComponentAttribution } from "./scan/attribute"
import { CORE_IGNORE_PATTERNS } from "./scan/discover"
import { ignoresFromRoot } from "./scan/drop-patterns"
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

export type LanguageCensusOptions = Pick<
  DetectComponentsOptions,
  "ignore" | "passesOverDirectory" | "languageDrops" | "respectGitignore"
>

export async function countLanguagesPerRoot(
  workspaceRoot: string,
  roots: readonly string[],
  options: LanguageCensusOptions,
): Promise<Map<string, LanguageCensus>> {
  const deep = Math.max(...roots.map((root) => rootDepth(root) + LANGUAGE_SCAN_DEPTH))
  const counts = new Map<string, LanguageCounts>(roots.map((root) => [root, new Map()]))
  for (const { file, language } of await sourceFiles(workspaceRoot, options, deep)) {
    for (const [root, perRoot] of counts) if (withinRoot(root, file)) count(perRoot, language)
  }
  return new Map([...counts].map(([root, perRoot]) => [root, censusOf(perRoot)]))
}

/** The census of the files below none of `roots`, at every depth: no root says where to stop. */
export async function countLanguagesOutside(
  workspaceRoot: string,
  roots: readonly string[],
  options: LanguageCensusOptions,
): Promise<LanguageCensus> {
  const isHeld = (file: string): boolean => roots.some((root) => isBelow(root, file))
  return censusOf(await countOutside(workspaceRoot, isHeld, options))
}

/** How many files of a language there are, enough for the census to name it. */
export interface LanguageFileCount {
  language: LanguageId
  files: number
}

/**
 * The languages of the files no Component holds, in the numbers the census names a language for, by
 * id: none where a Component is rooted at the workspace root, which holds them all.
 */
export async function languagesInNoComponent(
  workspaceRoot: string,
  components: readonly Component[],
  options: LanguageCensusOptions,
): Promise<LanguageFileCount[]> {
  if (components.some((component) => component.roots.some((root) => root === "."))) return []
  const attribute = buildComponentAttribution(components)
  const isHeld = (file: string): boolean => attribute(file) !== null
  return frequentIn(await countOutside(workspaceRoot, isHeld, options))
}

type LanguageCounts = Map<LanguageId, number>

async function countOutside(
  workspaceRoot: string,
  isHeld: (file: string) => boolean,
  options: LanguageCensusOptions,
): Promise<LanguageCounts> {
  const counts: LanguageCounts = new Map()
  for (const { file, language } of await sourceFiles(workspaceRoot, options)) {
    if (!isHeld(file)) count(counts, language)
  }
  return counts
}

function count(counts: LanguageCounts, language: LanguageId): void {
  counts.set(language, (counts.get(language) ?? 0) + 1)
}

async function sourceFiles(
  workspaceRoot: string,
  options: LanguageCensusOptions,
  deep?: number,
): Promise<{ file: string; language: LanguageId }[]> {
  const gitignore = (options.respectGitignore ?? true) ? openGitignoreTree(workspaceRoot) : null
  const files = await walk(["**/*"], {
    cwd: workspaceRoot,
    ignore: ignoresFromRoot([...CORE_IGNORE_PATTERNS, ...(options.ignore ?? [])], workspaceRoot),
    onlyFiles: true,
    // The census walks what discovery walks: a file only one of them reads would put a language in
    // `languages` that no scanned file has, or leave out one that a scanned file has.
    dot: true,
    followSymbolicLinks: false,
    skipNestedCheckouts: true,
    passesOverDirectory: options.passesOverDirectory,
    ...(deep === undefined ? {} : { deep }),
    gitignore,
  })
  const droppedByLanguage = languageDropMatcher(options.languageDrops ?? [])
  const found: { file: string; language: LanguageId }[] = []
  for (const file of files) {
    const language = languageOfExtension(file)
    if (language === null || droppedByLanguage(file)) continue
    if (gitignore?.ignores(file) === true) continue
    found.push({ file: toNfc(file), language })
  }
  return found
}

function rootDepth(root: string): number {
  return root === "." ? 0 : root.split("/").length
}

function withinRoot(root: string, file: string): boolean {
  if (root === ".") return directoryLevels(file) <= LANGUAGE_SCAN_DEPTH
  return isBelow(root, file) && directoryLevels(file.slice(root.length + 1)) <= LANGUAGE_SCAN_DEPTH
}

function isBelow(root: string, file: string): boolean {
  return file.startsWith(`${root}/`)
}

function directoryLevels(file: string): number {
  return file.split("/").length - 1
}

// A Component too small for any language to reach the threshold names every language it holds:
// choosing one would leave the others' files unread, and the choice would flip as files are added.
function censusOf(counts: ReadonlyMap<LanguageId, number>): LanguageCensus {
  const frequent = frequentIn(counts).map(({ language }) => language)
  if (frequent.length > 0) return { languages: frequent, named: true }
  return { languages: [...counts.keys()].sort(compareCodeUnit), named: false }
}

function frequentIn(counts: ReadonlyMap<LanguageId, number>): LanguageFileCount[] {
  const total = [...counts.values()].reduce((a, b) => a + b, 0)
  return [...counts]
    .filter(([, files]) => isFrequentLanguage(files, total))
    .map(([language, files]) => ({ language, files }))
    .sort(compareBy((entry) => entry.language))
}

/** Whether `count` files of a language among `total` are enough for the census to name it. */
export function isFrequentLanguage(count: number, total: number): boolean {
  return count >= LANGUAGE_MIN_FILES && count / total >= LANGUAGE_MIN_SHARE
}
