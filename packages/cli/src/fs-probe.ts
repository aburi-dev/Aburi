import { access, realpath, stat } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { CliError, errorCode, errorMessage } from "./errors"

export const ABSENT_ERRNOS: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"])

async function probe<T>(path: string, read: () => Promise<T>, absent: T): Promise<T> {
  try {
    return await read()
  } catch (error) {
    const code = errorCode(error)
    if (code !== null && ABSENT_ERRNOS.has(code)) return absent
    throw new CliError(`Failed to probe ${path}: ${errorMessage(error)}`, "runtime-error", {
      cause: error,
    })
  }
}

export async function pathExists(path: string): Promise<boolean> {
  return probe(
    path,
    async () => {
      await access(path)
      return true
    },
    false,
  )
}

/** Whether `a` and `b` are one directory entry, however each is spelled, cased or reached through a link. */
export async function samePlace(a: string, b: string): Promise<boolean> {
  if (a === b) return true
  const [first, second] = await Promise.all([identity(a), identity(b)])
  return first !== null && first === second
}

/** Null where there is nothing, or where the filesystem numbers no file (FAT and some shares give 0). */
async function identity(path: string): Promise<string | null> {
  return probe(
    path,
    async () => {
      const { dev, ino } = await stat(path, { bigint: true })
      return ino === 0n ? null : `${dev}:${ino}`
    },
    null,
  )
}

export async function pathKind(path: string): Promise<"nothing" | "file" | "directory"> {
  return probe(
    path,
    async () => ((await stat(path)).isDirectory() ? "directory" : "file"),
    "nothing",
  )
}

/** The path below `root`, POSIX; "" for the root itself, null outside it. */
export function relativeTo(root: string, path: string): string | null {
  const rel = relative(root, path)
  if (rel === "") return ""
  // Another drive is an absolute path to `relative`.
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null
  return rel.split(sep).join("/")
}

export function within(directory: string, path: string): boolean {
  return relativeTo(directory, path) !== null
}

/** From `path` up to `root`, nearest first; the two alone when `path` is not below `root`. */
export function directoriesUpTo(root: string, path: string): string[] {
  const below = relativeTo(root, path)
  if (below === null) return [path, root]
  const names = below === "" ? [] : below.split("/")
  return [...names.map((_, index) => join(root, ...names.slice(0, names.length - index))), root]
}

/** The path with every link resolved, as far as it exists: the watcher reports such paths. */
export async function canonicalPath(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    const parent = dirname(path)
    if (parent === path || errorCode(error) !== "ENOENT") return resolve(path)
    return join(await canonicalPath(parent), basename(path))
  }
}
