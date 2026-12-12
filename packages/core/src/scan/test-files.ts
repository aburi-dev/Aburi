import { posix } from "node:path"
import type { Config, Symbol as IRSymbol } from "@aburi/types"
import picomatch from "picomatch"
import { toNfc } from "../codepoints"

export const DEFAULT_TEST_FILES: readonly string[] = [
  "**/*.test.*",
  "**/*.spec.*",
  "**/*.test-d.*",
  "**/*.spec-d.*",
  "**/*_test.go",
  "**/__tests__/**",
  "**/__mocks__/**",
  "**/__fixtures__/**",
  "**/test/**",
  "**/tests/**",
  "**/e2e/**",
]

const DEFAULT_TEST_FILES_ENTRY = "..."

/** Whether the config's `testFiles` takes a workspace path for a test file's. */
export function testFilePredicate(config: Pick<Config, "testFiles">): (file: string) => boolean {
  const matches = testFileMatcher(testFilePatterns(config.testFiles))
  if (matches === null) return () => false
  const verdicts = new Map<string, boolean>()
  return (file) => {
    let verdict = verdicts.get(file)
    if (verdict === undefined) {
      verdict = matches(file)
      verdicts.set(file, verdict)
    }
    return verdict
  }
}

export function markTestFiles(
  symbols: readonly IRSymbol[],
  isTestFile: (file: string) => boolean,
): IRSymbol[] {
  return symbols.map((symbol) =>
    isTestFile(symbol.source.file) ? { ...symbol, inTestFile: true } : symbol,
  )
}

function testFilePatterns(testFiles: readonly string[] | undefined): readonly string[] {
  if (testFiles === undefined) return DEFAULT_TEST_FILES
  return testFiles.flatMap((pattern) =>
    pattern === DEFAULT_TEST_FILES_ENTRY ? DEFAULT_TEST_FILES : [pattern],
  )
}

/**
 * The walk skips a `!` entry of `ignore`. Here one carves files out of the others instead, as
 * picomatch would otherwise read `!src/test/**` alone as every other file in the workspace.
 */
function testFileMatcher(patterns: readonly string[]): ((file: string) => boolean) | null {
  const included: string[] = []
  const excluded: string[] = []
  for (const pattern of patterns) {
    const negated = pattern.startsWith("!") && !pattern.startsWith("!(")
    if (negated) excluded.push(asTheWalkReads(pattern.slice(1)))
    else included.push(asTheWalkReads(pattern))
  }
  if (included.length === 0) return null
  const options = { dot: true, posix: true }
  const isIncluded = picomatch(included, options)
  if (excluded.length === 0) return isIncluded
  const isExcluded = picomatch(excluded, options)
  return (file) => isIncluded(file) && !isExcluded(file)
}

/** The walk reads an `ignore` entry that does not end in `*` as a directory too; the IR spells every path in NFC. */
function asTheWalkReads(pattern: string): string {
  return posix.normalize(toNfc(pattern.endsWith("*") ? pattern : `${pattern}/**`))
}
