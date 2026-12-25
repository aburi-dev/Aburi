import { isAbsolute, posix, sep } from "node:path"
import picomatch from "picomatch"
import { escapePath } from "tinyglobby"
import { toNfc } from "../codepoints"

/** The walk skips a `!` entry of `ignore`; an extglob's `!(` is a pattern like any other. */
export function isNegated(pattern: string): boolean {
  return pattern.startsWith("!") && !pattern.startsWith("!(")
}

// A pattern that opens with `/` names what lies at the workspace root, as a line of the root's
// `.gitignore` does. Past the `/`, a `!` is the first character of a name and negates nothing.
function anchoredAtTheRoot(pattern: string): string {
  const anchored = pattern.replace(/^\/+(?=[^/])/, "")
  return anchored === pattern ? pattern : asName(anchored)
}

function asName(pattern: string): string {
  return isNegated(pattern) ? `\\${pattern}` : pattern
}

/**
 * `ignore` entries as patterns from the workspace root, none of them absolute: the glob would read
 * that one from the root of the filesystem, and walk every directory between the two. An absolute
 * path of something in the workspace names it too, beside what one that opens with `/` names there.
 */
export function ignoresFromRoot(patterns: readonly string[], workspaceRoot: string): string[] {
  const root = toNfc(workspaceRoot.split(sep).join("/")).replace(/\/+$/, "")
  const spellings = root === "" ? [] : [root, escapePath(root)]
  return patterns.flatMap((pattern) => {
    if (/^\/+$/.test(pattern)) return []
    const onADrive = isAbsolute(pattern) && !pattern.startsWith("/")
    const anchored = onADrive ? [] : [anchoredAtTheRoot(pattern)]
    const spelled = spellings.find((spelling) => toNfc(pattern).startsWith(`${spelling}/`))
    if (spelled === undefined) return anchored
    const below = toNfc(pattern).slice(spelled.length).replace(/^\/+/, "")
    // `/app/**` in a workspace at `/app` is its `app/`, not all of it.
    return /^\**(?:\/|$)/.test(below) ? anchored : [...anchored, asName(below)]
  })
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
