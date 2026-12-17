import { join, resolve } from "node:path"
import { canonicalPath, relativeTo } from "../fs-probe"
import type { GitRunner } from "../git/runner"
import {
  readShape,
  relevantChanges,
  type ShapeOptions,
  type WorkspaceShape,
} from "../workspace-changes"

/** A git directory outside the workspace root, and a glob, relative to it, of the files there that move a ref. */
export interface RefWatcher {
  readonly directory: string
  readonly pattern: string
}

export interface WatchedWorkspace {
  /** The git directories outside the root that the root's watch does not reach. */
  readonly refWatchers: readonly RefWatcher[]
  /** Whether a change to any of `paths`, absolute, can change what the server answers. */
  changesTheAnswers(paths: readonly string[]): Promise<boolean>
}

export interface WatchedWorkspaceOptions {
  readonly cwd: string
  /** The workspace root, canonical. */
  readonly root: string
  readonly shape: ShapeOptions
  readonly git: GitRunner
}

/**
 * A change starts a scan when it moves a ref, which may name the revision the working tree is
 * compared with, or when it is to a file the scan's walk reads, or to the config: the walk's
 * filter, the scans' own writes and the config are read afresh for each batch, as the next scan
 * reads them.
 */
export async function watchedWorkspace(
  options: WatchedWorkspaceOptions,
): Promise<WatchedWorkspace> {
  const { cwd, root } = options
  const { own, common } = await gitDirectories(options.git, cwd, root)
  let shape: WorkspaceShape | null = null
  return {
    refWatchers: refWatchers(root, own, common),
    async changesTheAnswers(paths) {
      const read: string[] = []
      for (const path of await Promise.all(paths.map((each) => physical(root, each)))) {
        const ref = movesARef(path, own, common)
        if (ref === true) return true
        if (ref === null) read.push(path)
      }
      if (read.length === 0) return false
      shape = await readShape(cwd, root, options.shape, shape)
      return (await relevantChanges(read, shape)).length > 0
    },
  }
}

/**
 * The repository's own directory for this worktree, and the one its worktrees share; a workspace
 * with none yet is given the ones `git init` would make, so a repository made later is seen.
 */
async function gitDirectories(
  git: GitRunner,
  cwd: string,
  root: string,
): Promise<{ own: string; common: string }> {
  try {
    const { stdout } = await git.run(["rev-parse", "--git-dir", "--git-common-dir"], { cwd })
    const [own, common] = stdout.split(/\r?\n/)
    if (own !== undefined && own !== "" && common !== undefined && common !== "") {
      return {
        own: await canonicalPath(resolve(cwd, own)),
        common: await canonicalPath(resolve(cwd, common)),
      }
    }
  } catch {
    // Outside a repository, or with no git to ask.
  }
  const made = join(root, ".git")
  return { own: made, common: made }
}

/**
 * True for a change that moves a ref: a checkout rewrites `HEAD`, a commit or a fetch a ref under
 * `refs/`, and `git pack-refs` moves refs into `packed-refs`. False for any other file in a git
 * directory, and null for a file outside them.
 */
function movesARef(path: string, own: string, common: string): boolean | null {
  const inOwn = relativeTo(own, path)
  if (inOwn !== null && (inOwn === "HEAD" || inOwn.startsWith("refs/"))) return true
  const inCommon = relativeTo(common, path)
  if (inCommon !== null && (inCommon === "packed-refs" || inCommon.startsWith("refs/"))) return true
  return inOwn === null && inCommon === null ? null : false
}

function refWatchers(root: string, own: string, common: string): RefWatcher[] {
  const outside = (directory: string) => relativeTo(root, directory) === null
  if (own === common)
    return outside(own) ? [{ directory: own, pattern: "{HEAD,packed-refs,refs/**}" }] : []
  return [
    ...(outside(own) ? [{ directory: own, pattern: "{HEAD,refs/**}" }] : []),
    ...(outside(common) ? [{ directory: common, pattern: "{packed-refs,refs/**}" }] : []),
  ]
}

/** Below the root, the path as the walk names it; elsewhere, with every link resolved. */
async function physical(root: string, path: string): Promise<string> {
  return relativeTo(root, path) === null ? canonicalPath(path) : path
}
