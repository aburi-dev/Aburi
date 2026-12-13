import { join, posix } from "node:path"
import picomatch from "picomatch"
import { toNfc } from "../codepoints"
import { isRepository } from "../git-directory"
import { REPOSITORY_MARKER } from "../workspace-root"
import { CORE_IGNORE_PATTERNS, type DiscoverOptions } from "./discover"
import { openGitignoreTree } from "./gitignore"

export type WorkspaceFilterOptions = Pick<
  DiscoverOptions,
  "workspaceRoot" | "ignore" | "langDropPatterns" | "respectGitignore"
>

/**
 * What the scan's walk passes over, asked one path at a time. A path is POSIX and relative to the
 * workspace root.
 */
export interface WorkspaceFilter {
  /**
   * A drop pattern names the path or a directory above it, it lies in a `.git` directory, or it is
   * or lies in a directory below the root that is a checkout of its own, as a submodule is.
   */
  passesOver(path: string): boolean
  /** {@link passesOver}, or `.gitignore` excludes the path while the scan respects it. */
  excludes(path: string): Promise<boolean>
}

/**
 * The `.gitignore` files are read as the first path below them is asked about, and kept. Whether a
 * directory is a checkout is read at each ask, as one may be cloned or removed while a watcher asks.
 */
export function workspaceFilter(options: WorkspaceFilterOptions): WorkspaceFilter {
  const dropped = picomatch(
    [...CORE_IGNORE_PATTERNS, ...(options.ignore ?? []), ...(options.langDropPatterns ?? [])]
      .filter((pattern) => !isNegated(pattern))
      .map(asTheWalkReads),
    { dot: true, posix: true },
  )
  const gitignore =
    (options.respectGitignore ?? true) ? openGitignoreTree(options.workspaceRoot) : null
  // The walk prunes a directory a pattern names, so a pattern such as `src/*` drops what lies
  // below, and lists none of a nested checkout, which git reads as another repository's.
  const passesOver = (path: string): boolean => {
    const segments = toNfc(path).split("/")
    if (segments.includes(REPOSITORY_MARKER)) return true
    for (let end = 1; end <= segments.length; end++) {
      const prefix = segments.slice(0, end).join("/")
      if (dropped(prefix)) return true
      if (isCheckout(join(options.workspaceRoot, prefix))) return true
    }
    return false
  }
  return {
    passesOver,
    excludes: async (path) =>
      passesOver(path) || (gitignore !== null && (await gitignore.ignores(toNfc(path)))),
  }
}

// A `.git` that cannot be read fails the walk, which says so.
function isCheckout(directory: string): boolean {
  try {
    return isRepository(join(directory, REPOSITORY_MARKER))
  } catch {
    return false
  }
}

/** The walk skips a `!` entry of `ignore`; an extglob's `!(` is a pattern like any other. */
export function isNegated(pattern: string): boolean {
  return pattern.startsWith("!") && !pattern.startsWith("!(")
}

/** The walk reads an `ignore` entry that does not end in `*` as a directory too; the IR spells every path in NFC. */
export function asTheWalkReads(pattern: string): string {
  return posix.normalize(toNfc(pattern.endsWith("*") ? pattern : `${pattern}/**`))
}
