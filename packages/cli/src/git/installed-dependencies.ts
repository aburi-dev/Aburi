import { type Dirent, readdirSync, rmdirSync, unlinkSync } from "node:fs"
import { mkdir, readdir, realpath, symlink } from "node:fs/promises"
import { join, posix } from "node:path"
import { errorCode } from "../errors"
import { ABSENT_ERRNOS, pathKind, relativeTo } from "../fs-probe"
import { readManifest } from "../package-manifest"
import { trackedPaths } from "./index-listing"

const MANIFEST = "package.json"
const INSTALLED = "node_modules"

export interface DependencyLinking {
  /** The checkout made without dependencies. */
  readonly checkoutRoot: string
  /** What `git ls-files` lists in it. */
  readonly checkoutListing: string
  /** The checkout of the same repository whose installed dependencies it is given. */
  readonly installedRoot: string
  /** Told of each directory of links before it is filled. */
  readonly made: (directory: string) => void
}

interface LinkRoots {
  readonly checkoutRoot: string
  /** With every link on the way to it followed, as the paths compared with it are. */
  readonly realInstalledRoot: string
}

/**
 * Makes, beside each manifest the checkout tracks, a `node_modules` of links to what the same
 * directory under `installedRoot` holds. A package of the repository's own is linked to the
 * checkout's copy, whose revision is the one being read, unless only the installed one has the
 * package, or the build its manifest sends importers to.
 */
export async function linkInstalledDependencies(linking: DependencyLinking): Promise<void> {
  const { checkoutRoot, checkoutListing, installedRoot, made } = linking
  const roots: LinkRoots = { checkoutRoot, realInstalledRoot: await realpath(installedRoot) }
  for (const manifest of trackedPaths(checkoutListing)) {
    if (posix.basename(manifest) !== MANIFEST) continue
    const directory = join(posix.dirname(manifest), INSTALLED)
    const source = join(roots.realInstalledRoot, directory)
    const target = join(checkoutRoot, directory)
    const entries = await entriesOf(source)
    if (entries === null || (await pathKind(target)) !== "nothing") continue
    made(target)
    await linkEntries(entries, source, target, roots)
  }
}

const UNLINK_PASSES = 3

/**
 * Removes a directory `linkInstalledDependencies` made, never following a link out of it, and throws
 * where some of it is left. Git is not left to: some of its Windows versions delete what a junction
 * leads to.
 */
export function unlinkInstalledDependencies(directory: string): void {
  for (let pass = 1; ; pass++) {
    try {
      unlinkOnce(directory)
      return
    } catch (error) {
      // A fatal signal can interrupt the linking, and a link then land in a directory already read.
      if (pass === UNLINK_PASSES) throw error
    }
  }
}

/** Removes all it can, then throws the first failure. */
function unlinkOnce(directory: string): void {
  const failures: unknown[] = []
  const attempt = (step: () => void): void => {
    try {
      step()
    } catch (error) {
      if (!isAbsent(error)) failures.push(error)
    }
  }
  let entries: Dirent[] = []
  attempt(() => {
    entries = readdirSync(directory, { withFileTypes: true })
  })
  for (const entry of entries) {
    const path = join(directory, entry.name)
    attempt(() => (entry.isDirectory() ? unlinkOnce(path) : unlinkSync(path)))
  }
  attempt(() => rmdirSync(directory))
  if (failures.length > 0) throw failures[0]
}

async function linkEntries(
  entries: readonly Dirent[],
  source: string,
  target: string,
  roots: LinkRoots,
): Promise<void> {
  await mkdir(target)
  const linked = await Promise.allSettled(
    entries.map(async (entry) => {
      const from = join(source, entry.name)
      const to = join(target, entry.name)
      if (entry.isDirectory()) {
        const scoped = entry.name.startsWith("@") ? await entriesOf(from) : null
        if (scoped === null) await linkDirectory(from, to)
        else await linkEntries(scoped, from, to, roots)
      } else if (entry.isSymbolicLink() && (await pathKind(from)) === "directory") {
        await linkDirectory(await copyToRead(await realpath(from), roots), to)
      }
    }),
  )
  // Only once each has ended, so none makes a link after this has thrown.
  for (const outcome of linked) if (outcome.status === "rejected") throw outcome.reason
}

// What Windows creates without privilege; elsewhere Node makes an ordinary symlink of it.
function linkDirectory(target: string, path: string): Promise<void> {
  return symlink(target, path, "junction")
}

async function copyToRead(installed: string, roots: LinkRoots): Promise<string> {
  const path = relativeTo(roots.realInstalledRoot, installed)
  if (path === null || path === "" || path.split("/").includes(INSTALLED)) return installed
  const own = join(roots.checkoutRoot, path)
  if ((await pathKind(own)) !== "directory") return installed
  // A build the repository does not track is in the installed copy alone, and its importers there
  // read the package through it.
  for (const directory of entryDirectories((await readManifest(join(own, MANIFEST))) ?? {})) {
    if (
      (await pathKind(join(own, directory))) === "nothing" &&
      (await pathKind(join(installed, directory))) === "directory"
    ) {
      return installed
    }
  }
  return own
}

const IMPORT_CONDITIONS: ReadonlySet<string> = new Set([
  "types",
  "import",
  "require",
  "node",
  "default",
])

/**
 * The directories of the files its manifest names for importers, for types where it says which are;
 * of a pattern, the directory its `*` is in.
 */
function entryDirectories(manifest: Readonly<Record<string, unknown>>): string[] {
  const { exports, types, typings, main } = manifest
  const targets = exports === undefined ? [types ?? typings ?? main] : targetsOf(exports)
  return targets
    .filter((target): target is string => typeof target === "string")
    .map((target) => posix.dirname(`${target.split("*", 1)[0]}*`))
}

function targetsOf(exports: unknown): unknown[] {
  if (Array.isArray(exports)) return exports.flatMap(targetsOf)
  if (typeof exports !== "object" || exports === null) return [exports]
  const entries = Object.entries(exports)
  if (entries.some(([key]) => key.startsWith("."))) {
    return entries.flatMap(([, target]) => targetsOf(target))
  }
  const read = entries.find(([condition]) => IMPORT_CONDITIONS.has(condition))
  return read === undefined ? [] : targetsOf(read[1])
}

async function entriesOf(directory: string): Promise<Dirent[] | null> {
  try {
    return await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if (isAbsent(error)) return null
    throw error
  }
}

function isAbsent(error: unknown): boolean {
  return ABSENT_ERRNOS.has(errorCode(error) ?? "")
}
