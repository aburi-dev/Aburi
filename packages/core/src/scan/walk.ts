import { type Dirent, readdir, realpath, type Stats, stat } from "node:fs"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import { type FileSystemAdapter, type GlobOptions, glob } from "tinyglobby"
import { CoreError } from "../errors"
import { isRepository } from "../git-directory"
import { compareBy } from "../order"
import { REPOSITORY_MARKER } from "../workspace-root"
import { describeThrown, isVanishedFile } from "./faults"
import type { GitignoreTree } from "./gitignore"

/**
 * Whether a walk passes over a directory, given its path and the names it lists. It does not
 * reject: what it cannot read it answers `false` for, and the walk meets the same fault itself.
 */
export type PassesOverDirectory = (directory: string, names: readonly string[]) => Promise<boolean>

export interface WalkOptions
  extends Pick<
    GlobOptions,
    | "absolute"
    | "deep"
    | "dot"
    | "expandDirectories"
    | "followSymbolicLinks"
    | "ignore"
    | "onlyFiles"
  > {
  cwd: string
  /**
   * The rules under which a directory they exclude may go unlisted, `null` when none apply. They
   * excuse a failed listing only: a match under a directory they exclude is still returned.
   */
  gitignore: GitignoreTree | null
  /**
   * Whether a directory below `cwd` that holds a `.git` git reads as a repository goes unlisted: git
   * takes it for another checkout and lists none of its files as this one's.
   */
  skipNestedCheckouts: boolean
  /** Asked of each directory below `cwd`; none is passed over without one. */
  passesOverDirectory?: PassesOverDirectory | undefined
}

interface UnreadPath {
  path: string
  step: "listed" | "followed" | "checked"
  error: NodeJS.ErrnoException
}

type Callback<T> = (error: NodeJS.ErrnoException | null, value: T) => void

export async function walk(patterns: readonly string[], options: WalkOptions): Promise<string[]> {
  const { gitignore, skipNestedCheckouts, passesOverDirectory, ...globOptions } = options
  const root = resolve(options.cwd)
  const unread: UnreadPath[] = []
  const passesOver: PassesOverDirectory = async (directory, names) => {
    if (resolve(directory) === root) return false
    if (skipNestedCheckouts && holdsRepository(directory, names)) return true
    return (await passesOverDirectory?.(directory, names)) === true
  }
  const fs = recordingFailures(unread, passesOver)
  const matches = await glob(patterns, { ...globOptions, fs })
  await refuseUnread(root, unread, gitignore)
  return matches
}

function recordingFailures(
  unread: UnreadPath[],
  passesOver: PassesOverDirectory,
): FileSystemAdapter {
  const listing = (path: string, options: { withFileTypes: true }, done: Callback<Dirent[]>) => {
    readdir(path, options, (error, entries) => {
      if (error !== null) {
        if (!vanishedDirectory(error, path)) unread.push({ path, step: "listed", error })
        done(error, entries)
        return
      }
      entriesWalked(path, entries, passesOver).then(
        (kept) => done(null, kept),
        (cause: NodeJS.ErrnoException) => {
          unread.push({ path, step: "checked", error: cause })
          done(cause, [])
        },
      )
    })
  }
  // The crawler stats what a link resolves to, and a failure there is named after the link.
  const linkTo = new Map<string, string>()
  const resolving = (path: string, done: Callback<string>) => {
    realpath(path, (error, resolved) => {
      if (error === null) linkTo.set(resolved, path)
      else if (!brokenLink(error)) unread.push({ path, step: "followed", error })
      done(error, resolved)
    })
  }
  const statting = (path: string, done: Callback<Stats>) => {
    stat(path, (error, stats) => {
      if (error !== null && !brokenLink(error)) {
        unread.push({ path: linkTo.get(path) ?? path, step: "followed", error })
      }
      done(error, stats)
    })
  }
  // The crawler calls each through this one overload, and passes its errors over.
  return {
    readdir: listing as typeof readdir,
    realpath: resolving as typeof realpath,
    stat: statting as typeof stat,
  }
}

// The `.git` is dropped in the listing rather than by a glob, which would not reach it under a
// pattern that spells a dot when `dot` is off.
async function entriesWalked(
  path: string,
  entries: Dirent[],
  passesOver: PassesOverDirectory,
): Promise<Dirent[]> {
  const names = entries.map((entry) => entry.name)
  if (await passesOver(path, names)) return []
  return names.includes(REPOSITORY_MARKER)
    ? entries.filter((entry) => entry.name !== REPOSITORY_MARKER)
    : entries
}

function holdsRepository(directory: string, names: readonly string[]): boolean {
  return names.includes(REPOSITORY_MARKER) && isRepository(join(directory, REPOSITORY_MARKER))
}

// A listing also fails when the lookup of an entry whose type the filesystem leaves unreported
// does, and the crawler then drops every entry beside it.
function vanishedDirectory(error: NodeJS.ErrnoException, path: string): boolean {
  if (!isVanishedFile(error)) return false
  return error.path === undefined || resolve(error.path) === resolve(path)
}

// A link that dangles or loops is what the commit holds, so every checkout passes it over alike.
function brokenLink(error: NodeJS.ErrnoException): boolean {
  return isVanishedFile(error) || error.code === "ELOOP"
}

async function refuseUnread(
  root: string,
  unread: readonly UnreadPath[],
  gitignore: GitignoreTree | null,
): Promise<void> {
  const paths = unread
    .map((entry) => ({ ...entry, directory: relative(root, entry.path).split(sep).join("/") }))
    .sort(compareBy((entry) => entry.directory))
  for (const { directory, step, error } of paths) {
    if (await ignoredDirectory(directory, gitignore)) continue
    const absolute = resolve(root, directory)
    const remedy =
      gitignore === null ? "" : ". Exclude it in .gitignore, or let this process read it"
    throw new CoreError(
      `${UNREAD_SUBJECT[step](absolute)}: ${describeThrown(error)}${remedy}`,
      { code: "scan-directory-unreadable", value: absolute },
      { cause: error },
    )
  }
}

const UNREAD_SUBJECT: Record<UnreadPath["step"], (path: string) => string> = {
  listed: (path) => `Directory "${path}" could not be listed`,
  followed: (path) => `Link "${path}" could not be followed`,
  checked: (path) =>
    `The .git in "${path}" could not be read to tell whether it is another checkout`,
}

async function ignoredDirectory(
  directory: string,
  gitignore: GitignoreTree | null,
): Promise<boolean> {
  // No rule excludes the root, and the workspace's rules say nothing about what lies outside it.
  if (gitignore === null || directory === "" || isAbsolute(directory)) return false
  if (directory === ".." || directory.startsWith("../")) return false
  return gitignore.ignoresDirectory(directory)
}
