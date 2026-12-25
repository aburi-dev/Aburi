import { type Dirent, readdir, realpath, type Stats, stat } from "node:fs"
import { join, relative, resolve, sep } from "node:path"
import { type FileSystemAdapter, type GlobOptions, glob } from "tinyglobby"
import { CoreError } from "../errors"
import { isRepository } from "../git-directory"
import { compareBy } from "../order"
import { REPOSITORY_MARKER } from "../workspace-root"
import { describeThrown, isVanishedFile } from "./faults"
import type { GitignoreTree } from "./gitignore"

/**
 * Whether a walk passes over a directory, given its absolute path and the names it lists. A
 * rejection ends the walk, naming the directory.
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
   * The rules whose excluded directories go unlisted, `null` when none apply. A file they exclude
   * in a directory they do not is still returned.
   */
  gitignore: GitignoreTree | null
  /**
   * Whether a directory below `cwd` that holds a `.git` git reads as a repository goes unlisted: git
   * takes it for another checkout and lists none of its files as this one's.
   */
  skipNestedCheckouts: boolean
  /**
   * Whether a directory, by its path below `cwd`, goes unlisted. It is asked before the directory is
   * read, so one the process cannot read ends no walk that leaves it out.
   */
  leavesOut?: ((directory: string) => boolean) | undefined
  /** Asked of each directory the walk lists below `cwd`, save the checkouts it skips. */
  passesOverDirectory?: PassesOverDirectory | undefined
}

interface UnreadPath {
  path: string
  step: "listed" | "followed" | "checked" | "asked" | "judged"
  error: unknown
}

interface PassOverCheck {
  step: "checked" | "asked"
  passesOver: (directory: string, names: readonly string[]) => boolean | Promise<boolean>
}

type Callback<T> = (error: NodeJS.ErrnoException | null, value: T) => void

export async function walk(patterns: readonly string[], options: WalkOptions): Promise<string[]> {
  const { gitignore, skipNestedCheckouts, leavesOut, passesOverDirectory, ...globOptions } = options
  const root = resolve(options.cwd)
  const unread: UnreadPath[] = []
  const checks: PassOverCheck[] = []
  if (skipNestedCheckouts) checks.push({ step: "checked", passesOver: holdsRepository })
  if (passesOverDirectory !== undefined) {
    checks.push({ step: "asked", passesOver: passesOverDirectory })
  }
  const fs = recordingFailures(
    unread,
    root,
    checks,
    (directory) =>
      leavesOut?.(directory) === true || gitignore?.ignoresDirectory(directory) === true,
  )
  const matches = await glob(patterns, { ...globOptions, fs })
  refuseUnread(root, unread, gitignore)
  return matches
}

function recordingFailures(
  unread: UnreadPath[],
  root: string,
  checks: readonly PassOverCheck[],
  leavesOut: (directory: string) => boolean,
): FileSystemAdapter {
  const told = async (
    path: string,
    step: UnreadPath["step"],
    ask: () => boolean | Promise<boolean>,
  ): Promise<boolean> => {
    try {
      return await ask()
    } catch (error) {
      unread.push({ path, step, error })
      return true
    }
  }
  const passedOver = async (path: string, entries: readonly Dirent[]): Promise<boolean> => {
    const directory = resolve(path)
    if (directory === root) return false
    const names = entries.map((entry) => entry.name)
    for (const { step, passesOver } of checks) {
      if (await told(path, step, () => passesOver(directory, names))) return true
    }
    return false
  }
  const keptOf = async (path: string, entries: readonly Dirent[]): Promise<Dirent[]> => {
    if (await passedOver(path, entries)) return []
    const kept: Dirent[] = []
    for (const entry of withoutGitStore(entries)) {
      // Nothing under a directory git excludes can be re-included, so git does not list one either.
      if (entry.isDirectory()) {
        const directory = join(path, entry.name)
        if (await told(directory, "judged", () => leavesOut(posixFrom(root, directory)))) continue
      }
      kept.push(entry)
    }
    return kept
  }
  const listing = (path: string, options: { withFileTypes: true }, done: Callback<Dirent[]>) => {
    readdir(path, options, (error, entries) => {
      if (error !== null) {
        if (!vanishedDirectory(error, path)) unread.push({ path, step: "listed", error })
        done(error, entries)
        return
      }
      void keptOf(path, entries).then((kept) => done(null, kept))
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
function withoutGitStore(entries: readonly Dirent[]): Dirent[] {
  return entries.filter((entry) => entry.name !== REPOSITORY_MARKER)
}

function holdsRepository(directory: string, names: readonly string[]): boolean {
  return names.includes(REPOSITORY_MARKER) && isRepository(join(directory, REPOSITORY_MARKER))
}

function posixFrom(root: string, path: string): string {
  return relative(root, path).split(sep).join("/")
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

function refuseUnread(
  root: string,
  unread: readonly UnreadPath[],
  gitignore: GitignoreTree | null,
): void {
  const [first] = unread
    .map((entry) => ({ ...entry, directory: posixFrom(root, entry.path) }))
    .sort(compareBy((entry) => entry.directory))
  if (first === undefined) return
  const absolute = resolve(root, first.directory)
  let remedy = ""
  if (gitignore !== null && UNREAD_WITHOUT_ACCESS.has(first.step)) {
    // Until that file is usable, whether it excludes the path already cannot be told.
    const refusal = gitignore.refusalAbove(first.directory)
    if (refusal !== null) throw refusal
    remedy = ". Exclude it in .gitignore, or let this process read it"
  }
  throw new CoreError(
    `${UNREAD_SUBJECT[first.step](absolute)}: ${describeThrown(first.error)}${remedy}`,
    { code: "scan-directory-unreadable", value: absolute },
    { cause: first.error },
  )
}

const UNREAD_WITHOUT_ACCESS: ReadonlySet<UnreadPath["step"]> = new Set([
  "listed",
  "followed",
  "checked",
])

const UNREAD_SUBJECT: Record<UnreadPath["step"], (path: string) => string> = {
  listed: (path) => `Directory "${path}" could not be listed`,
  followed: (path) => `Link "${path}" could not be followed`,
  checked: (path) =>
    `The .git in "${path}" could not be read to tell whether it is another checkout`,
  asked: (path) => `Whether to pass over directory "${path}" could not be told`,
  judged: (path) => `Whether .gitignore excludes directory "${path}" could not be told`,
}
