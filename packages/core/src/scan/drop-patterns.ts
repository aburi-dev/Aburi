import { posix } from "node:path"
import picomatch from "picomatch"
import { toNfc } from "../codepoints"

/** The walk skips a `!` entry of `ignore`; an extglob's `!(` is a pattern like any other. */
export function isNegated(pattern: string): boolean {
  return pattern.startsWith("!") && !pattern.startsWith("!(")
}

/** The walk reads an `ignore` entry that does not end in `*` as a directory too; the IR spells every path in NFC. */
export function asTheWalkReads(pattern: string): string {
  return posix.normalize(toNfc(pattern.endsWith("*") ? pattern : `${pattern}/**`))
}

/**
 * Whether drop patterns name a workspace-relative POSIX path or a directory above it, as the walk
 * reads its `ignore` entries. The walk prunes a directory a pattern names, so `src/*` drops what lies
 * below `src/gen` too.
 */
export function dropPatternMatcher(patterns: readonly string[]): (path: string) => boolean {
  const written = patterns.filter((pattern) => !isNegated(pattern))
  if (written.length === 0) return () => false
  const matches = picomatch(written.map(asTheWalkReads), { dot: true, posix: true })
  return (path) => {
    const normalized = toNfc(path)
    for (let end = normalized.indexOf("/"); end !== -1; end = normalized.indexOf("/", end + 1)) {
      if (matches(normalized.slice(0, end))) return true
    }
    return matches(normalized)
  }
}
