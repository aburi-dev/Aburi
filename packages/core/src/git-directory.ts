import type { Stats } from "node:fs"
import { lstat, readFile, readlink, stat } from "node:fs/promises"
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
 */
export async function isRepository(path: string): Promise<boolean> {
  return (await readDotGit(path)).kind === "repository"
}

export async function readDotGit(path: string): Promise<DotGit> {
  const entry = await statOrNull(path)
  if (entry === null) return NONE
  if (entry.isDirectory()) return (await isGitDirectory(path)) ? REPOSITORY : NONE
  if (!entry.isFile()) return NONE
  if (entry.size > POINTER_SIZE_LIMIT)
    return refused("larger than the 1 MiB git reads a pointer from")
  const text = await readText(path)
  if (text === undefined) return NONE
  if (!text.startsWith(GITDIR_POINTER))
    return refused('not a pointer, since it does not open with "gitdir: "')
  const named = text.slice(GITDIR_POINTER.length).replace(/[\r\n]+$/, "")
  if (named.length === 0) return refused("a pointer that names no directory")
  const target = isAbsolute(named) ? named : resolve(dirname(path), named)
  if (await isGitDirectory(target)) return REPOSITORY
  return refused(`a pointer to ${target}, which is no git directory`)
}

const REPOSITORY: DotGit = { kind: "repository" }
const NONE: DotGit = { kind: "none" }

function refused(detail: string): DotGit {
  return { kind: "refused", detail }
}

// Git's own test: a `HEAD` naming a ref or a commit, and `objects/` and `refs/` in the directory
// the git directory shares them from, which a linked worktree's `commondir` names.
async function isGitDirectory(dir: string): Promise<boolean> {
  if (!(await hasValidHead(dir))) return false
  const common = await commonDirectoryOf(dir)
  return (await isDirectory(join(common, "objects"))) && (await isDirectory(join(common, "refs")))
}

async function hasValidHead(dir: string): Promise<boolean> {
  const head = join(dir, "HEAD")
  const link = await lstatOrNull(head)
  if (link === null) return false
  if (link.isSymbolicLink()) return (await linkTargetOf(head))?.startsWith("refs/") === true
  if (!link.isFile()) return false
  const text = (await readText(head)) ?? ""
  if (text.startsWith("ref:")) return text.slice("ref:".length).trimStart().startsWith("refs/")
  return DETACHED_HEAD.test(text)
}

// Git reads a detached HEAD by the object id it opens with, and the shortest id it hashes is 40 digits.
const DETACHED_HEAD = /^[0-9a-f]{40}/i

async function commonDirectoryOf(dir: string): Promise<string> {
  const named = (await readText(join(dir, "commondir")))?.trimEnd()
  if (named === undefined || named.length === 0) return dir
  return isAbsolute(named) ? named : resolve(dir, named)
}

async function isDirectory(path: string): Promise<boolean> {
  return (await statOrNull(path))?.isDirectory() === true
}

// A `git worktree remove` running beside the scan takes a store away between two of these reads,
// and what is gone is no repository.
async function statOrNull(path: string): Promise<Stats | null> {
  return unlessVanished(() => stat(path))
}

async function lstatOrNull(path: string): Promise<Stats | null> {
  return unlessVanished(() => lstat(path))
}

async function linkTargetOf(path: string): Promise<string | null> {
  return unlessVanished(() => readlink(path))
}

async function readText(path: string): Promise<string | undefined> {
  return (await unlessVanished(() => readFile(path, "utf8"))) ?? undefined
}

async function unlessVanished<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read()
  } catch (error: unknown) {
    if (isVanishedFile(error)) return null
    throw error
  }
}
