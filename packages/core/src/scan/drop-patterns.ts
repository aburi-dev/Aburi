import { posix } from "node:path"
import picomatch from "picomatch"
import { toNfc } from "../codepoints"

/** The walk skips a `!` entry of `ignore`; an extglob's `!(` is a pattern like any other. */
export function isNegated(pattern: string): boolean {
  return pattern.startsWith("!") && !pattern.startsWith("!(")
}

// A pattern that opens with `/` names what lies at the workspace root, as a line of the root's
// `.gitignore` does. Past the `/`, a `!` is the first character of a name and negates nothing.
function anchoredAtTheRoot(pattern: string): string {
  const anchored = pattern.replace(/^\/+(?=[^/])/, "")
  return anchored !== pattern && isNegated(anchored) ? `\\${anchored}` : anchored
}

/**
 * `ignore` entries as the walk's glob takes them. It reads one that opens with `/` from the root of
 * the filesystem, where the absolute path of a directory of the workspace still names it, so that
 * reading stays beside the anchored one.
 */
export function walkIgnores(patterns: readonly string[]): string[] {
  return patterns.flatMap((pattern) => [...new Set([pattern, anchoredAtTheRoot(pattern)])])
}

/** The walk reads an `ignore` entry that does not end in `*` as a directory too; the IR spells every path in NFC. */
export function asTheWalkReads(pattern: string): string {
  const anchored = anchoredAtTheRoot(pattern)
  return posix.normalize(toNfc(anchored.endsWith("*") ? anchored : `${anchored}/**`))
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
