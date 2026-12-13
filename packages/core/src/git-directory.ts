import { lstatSync, readFileSync, readlinkSync, type Stats, statSync } from "node:fs"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { isVanishedFile } from "./scan/faults"

const GITDIR_POINTER = "gitdir: "

// Git refuses a larger `.git` file as a pointer rather than reading a path out of it.
const POINTER_SIZE_LIMIT = 1 << 20

/**
 * What git makes of a `.git` at `path` while it walks up looking for the repository a directory is
 * in. `refused` is a file git stops at with an error, `detail` saying why: a `.git` file is never
 * walked past, as a directory that fails git's test is.
 */
export type DotGit =
  | { readonly kind: "repository" }
  | { readonly kind: "none" }
  | { readonly kind: "refused"; readonly detail: string }

/**
 * Whether a `.git` at `path` makes its directory a checkout as git reads one: a directory that is
 * a git directory, or a file opening with `gitdir: ` that names one.
 *
 * Read synchronously, so that a file watcher's matcher, which cannot wait, asks what the walk asks.
 * It is a few small reads, made only where a `.git` stands.
 */
export function isRepository(path: string): boolean {
  return readDotGit(path).kind === "repository"
}

export function readDotGit(path: string): DotGit {
  const entry = statOrNull(path)
  if (entry === null) return NONE
  if (entry.isDirectory()) return isGitDirectory(path) ? REPOSITORY : NONE
  if (!entry.isFile()) return NONE
  if (entry.size > POINTER_SIZE_LIMIT)
    return refused("larger than the 1 MiB git reads a pointer from")
  const text = readText(path)
  if (text === undefined) return NONE
  if (!text.startsWith(GITDIR_POINTER))
    return refused('not a pointer, since it does not open with "gitdir: "')
  const named = text.slice(GITDIR_POINTER.length).replace(/[\r\n]+$/, "")
  if (named.length === 0) return refused("a pointer that names no directory")
  const target = isAbsolute(named) ? named : resolve(dirname(path), named)
  if (isGitDirectory(target)) return REPOSITORY
  return refused(`a pointer to ${target}, which is no git directory`)
}

const REPOSITORY: DotGit = { kind: "repository" }
const NONE: DotGit = { kind: "none" }

function refused(detail: string): DotGit {
  return { kind: "refused", detail }
}

// Git's own test: a `HEAD` naming a ref or a commit, and `objects/` and `refs/` in the directory
// the git directory shares them from, which a linked worktree's `commondir` names.
function isGitDirectory(dir: string): boolean {
  if (!hasValidHead(dir)) return false
  const common = commonDirectoryOf(dir)
  return isDirectory(join(common, "objects")) && isDirectory(join(common, "refs"))
}

function hasValidHead(dir: string): boolean {
  const head = join(dir, "HEAD")
  const link = lstatOrNull(head)
  if (link === null) return false
  if (link.isSymbolicLink()) return linkTargetOf(head)?.startsWith("refs/") === true
  if (!link.isFile()) return false
  const text = readText(head) ?? ""
  if (text.startsWith("ref:")) return text.slice("ref:".length).trimStart().startsWith("refs/")
  return DETACHED_HEAD.test(text)
}

// Git reads a detached HEAD by the object id it opens with, and the shortest id it hashes is 40 digits.
const DETACHED_HEAD = /^[0-9a-f]{40}/i

function commonDirectoryOf(dir: string): string {
  const named = readText(join(dir, "commondir"))?.trimEnd()
  if (named === undefined || named.length === 0) return dir
  return isAbsolute(named) ? named : resolve(dir, named)
}

function isDirectory(path: string): boolean {
  return statOrNull(path)?.isDirectory() === true
}

// A `git worktree remove` running beside the scan takes a store away between two of these reads,
// and what is gone is no repository.
function statOrNull(path: string): Stats | null {
  return unlessVanished(() => statSync(path))
}

function lstatOrNull(path: string): Stats | null {
  return unlessVanished(() => lstatSync(path))
}

function linkTargetOf(path: string): string | null {
  return unlessVanished(() => readlinkSync(path))
}

function readText(path: string): string | undefined {
  return unlessVanished(() => readFileSync(path, "utf8")) ?? undefined
}

function unlessVanished<T>(read: () => T): T | null {
  try {
    return read()
  } catch (error: unknown) {
    if (isVanishedFile(error)) return null
    throw error
  }
}
