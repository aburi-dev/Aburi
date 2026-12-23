import { join } from "node:path"
import { toNfc } from "../codepoints"
import { isRepository } from "../git-directory"
import { REPOSITORY_MARKER } from "../workspace-root"
import { CORE_IGNORE_PATTERNS, type DiscoverOptions } from "./discover"
import { dropPatternMatcher } from "./drop-patterns"
import { openGitignoreTree } from "./gitignore"
import { languageDropMatcher } from "./language-drops"

export type WorkspaceFilterOptions = Pick<
  DiscoverOptions,
  "workspaceRoot" | "ignore" | "languageDrops" | "respectGitignore"
>

/**
 * Which files the scan's discovery leaves out, asked one path at a time. A path is POSIX and relative
 * to the workspace root.
 */
export interface WorkspaceFilter {
  /**
   * A core or `ignore` pattern names the path or a directory above it, a language's pattern names it
   * among the files of that language's extensions, it lies in a `.git` directory, or it is or lies in
   * a directory below the root that is a checkout of its own, as a submodule is.
   */
  passesOver(path: string): boolean
  /**
   * {@link passesOver}, or the path lies in a directory `.gitignore` excludes while the scan respects
   * it: the walk never comes to it. The excluded directory itself is not such a path, since the walk
   * reads its name.
   */
  neverReaches(path: string): boolean
  /** {@link passesOver}, or `.gitignore` excludes the path while the scan respects it. */
  excludes(path: string): boolean
}

/**
 * The `.gitignore` files are read as the first path below them is asked about, and kept. Whether a
 * directory is a checkout is read at each ask, as one may be cloned or removed while a watcher asks.
 */
export function workspaceFilter(options: WorkspaceFilterOptions): WorkspaceFilter {
  const dropped = dropPatternMatcher([...CORE_IGNORE_PATTERNS, ...(options.ignore ?? [])])
  const droppedByLanguage = languageDropMatcher(options.languageDrops ?? [])
  const gitignore =
    (options.respectGitignore ?? true) ? openGitignoreTree(options.workspaceRoot) : null
  const passesOver = (path: string): boolean => {
    if (dropped(path) || droppedByLanguage(path)) return true
    // The walk lists none of a nested checkout, which git reads as another repository's.
    const segments = toNfc(path).split("/")
    if (segments.includes(REPOSITORY_MARKER)) return true
    for (let end = 1; end <= segments.length; end++) {
      if (isCheckout(join(options.workspaceRoot, segments.slice(0, end).join("/")))) return true
    }
    return false
  }
  return {
    passesOver,
    neverReaches: (path) => {
      if (passesOver(path)) return true
      const lastSlash = path.lastIndexOf("/")
      return lastSlash > 0 && gitignore?.ignoresDirectory(toNfc(path.slice(0, lastSlash))) === true
    },
    excludes: (path) => passesOver(path) || gitignore?.ignores(toNfc(path)) === true,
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
