import { type Dirent, readdirSync, rmdirSync, unlinkSync } from "node:fs"
import { mkdir, readdir, realpath, symlink } from "node:fs/promises"
import { join, posix } from "node:path"
import { errorCode } from "../errors"
import { ABSENT_ERRNOS, pathKind, relativeTo } from "../fs-probe"
import { readManifest } from "../package-manifest"
import { trackedPaths } from "./index-listing"

const MANIFEST = "package.json"
const INSTALLED = "node_modules"

interface Checkout {
  readonly root: string
  readonly installedRoot: string
}

/**
 * Gives a checkout made without dependencies the ones `installedRoot`, another checkout of the
 * repository, has installed: beside each manifest `checkoutListing` tracks, a `node_modules` of links
 * to what the same directory there holds. A package of the repository's own is linked to the
 * checkout's copy, whose revision is the one being read. `made` is told of each directory before it
 * is filled.
 */
export async function linkInstalledDependencies(
  checkoutRoot: string,
  installedRoot: string,
  checkoutListing: string,
  made: (directory: string) => void,
): Promise<void> {
  const checkout: Checkout = { root: checkoutRoot, installedRoot: await realpath(installedRoot) }
  for (const manifest of trackedPaths(checkoutListing)) {
    if (posix.basename(manifest) !== MANIFEST) continue
    const directory = join(posix.dirname(manifest), INSTALLED)
    const source = join(checkout.installedRoot, directory)
    const target = join(checkoutRoot, directory)
    const entries = await entriesOf(source)
    if (entries === null || (await pathKind(target)) !== "nothing") continue
    made(target)
    await linkEntries(entries, source, target, checkout)
  }
}

/**
 * Removes a directory `linkInstalledDependencies` made, never following a link out of it. Git is not
 * left to: some of its Windows versions delete what a junction leads to.
 */
export function unlinkInstalledDependencies(directory: string): void {
  let entries: Dirent[]
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch (error) {
    if (isAbsent(error)) return
    throw error
  }
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) unlinkInstalledDependencies(path)
    else unlinkSync(path)
  }
  rmdirSync(directory)
}

async function linkEntries(
  entries: readonly Dirent[],
  source: string,
  target: string,
  checkout: Checkout,
): Promise<void> {
  await mkdir(target)
  await Promise.all(
    entries.map(async (entry) => {
      const from = join(source, entry.name)
      const to = join(target, entry.name)
      if (entry.isDirectory()) {
        const scoped = entry.name.startsWith("@") ? await entriesOf(from) : null
        if (scoped === null) await linkDirectory(from, to)
        else await linkEntries(scoped, from, to, checkout)
      } else if (entry.isSymbolicLink() && (await pathKind(from)) === "directory") {
        await linkDirectory(await copyToRead(await realpath(from), checkout), to)
      }
    }),
  )
}

// What Windows creates without privilege; elsewhere Node makes an ordinary symlink of it.
function linkDirectory(target: string, path: string): Promise<void> {
  return symlink(target, path, "junction")
}

async function copyToRead(installed: string, checkout: Checkout): Promise<string> {
  const path = relativeTo(checkout.installedRoot, installed)
  if (path === null || path === "" || path.split("/").includes(INSTALLED)) return installed
  const own = join(checkout.root, path)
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

/** Where in the package its manifest sends importers for types, a pattern as far as its `*`. */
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
