import { randomUUID } from "node:crypto"
import { writeFileSync } from "node:fs"
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path"
import { OUTPUT_DIR_GITIGNORE, OUTPUT_DIR_SOURCES, resolveOutputDir } from "./artifact-paths"
import { CliError, errorCode, errorMessage } from "./errors"
import { ABSENT_ERRNOS, samePlace } from "./fs-probe"
import { escapeGlob } from "./glob"
import type { WarnFn } from "./warn"

export type OutputCommand = "init" | "scan" | "watch" | "diff" | "explain"

export interface OutputArtefact {
  command: OutputCommand
  artefact: string
  path: string
}

type Step = "write" | "remove" | "list" | "read"

const OUTPUT_FLAG: Record<OutputCommand, "--output" | "--output-dir"> = {
  init: "--output",
  explain: "--output",
  scan: "--output-dir",
  watch: "--output-dir",
  diff: "--output-dir",
}

export async function writeOutputFile(output: OutputArtefact, contents: string): Promise<void> {
  try {
    await mkdir(dirname(output.path), { recursive: true })
    await writeFile(output.path, contents, "utf8")
  } catch (error) {
    throw cannot("write", output, error)
  }
}

const STAGING_SUFFIX = ".partial"

function stagingPrefix(path: string): string {
  return `.${basename(path)}.`
}

/** A glob of the names a write to a file or directory called `name` is staged under, beside it. */
export function stagingGlobOf(name: string): string {
  return `${escapeGlob(`.${name}.`)}*${escapeGlob(STAGING_SUFFIX)}`
}

function stagingPath(output: string): string {
  return join(dirname(output), `${stagingPrefix(output)}${randomUUID()}${STAGING_SUFFIX}`)
}

/**
 * Whether `path` is, or lies in, a place a write to `output` is staged in: a file
 * {@link writeOutputFileInChunks} writes, or a directory {@link writeOutputDirectory} fills or
 * moves an earlier directory aside to.
 */
export function isStagingPathOf(output: string, path: string): boolean {
  const inside = relative(dirname(output), path)
  if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    return false
  }
  const name = inside.split(sep)[0] ?? ""
  return name.startsWith(stagingPrefix(output)) && name.endsWith(STAGING_SUFFIX)
}

/**
 * Writes the chunks `produce` hands over as it makes them, so a document is never held whole. They
 * go to a file beside `output.path` that takes its place once `produce` returns, so a run that fails
 * part way leaves an earlier run's file as it was. What `produce` throws is rethrown as it is; a
 * failure to write is the output's, worded as `writeOutputFile` words it.
 */
export async function writeOutputFileInChunks(
  output: OutputArtefact,
  produce: (write: (chunk: string) => void) => void,
): Promise<void> {
  const staging = stagingPath(output.path)
  let handle: FileHandle
  try {
    await mkdir(dirname(output.path), { recursive: true })
    if ((await stat(output.path).catch(() => null))?.isDirectory()) {
      throw outputIsADirectory(output)
    }
    handle = await open(staging, "wx")
  } catch (error) {
    throw error instanceof CliError ? error : cannot("write", output, error)
  }
  const failedWrites: unknown[] = []
  let produced = false
  try {
    produce((chunk) => {
      try {
        writeFileSync(handle.fd, chunk)
      } catch (error) {
        failedWrites.push(error)
        throw error
      }
    })
    produced = true
    await handle.close()
    await rename(staging, output.path)
  } catch (error) {
    if (!produced) await handle.close().catch(() => undefined)
    await rm(staging, { force: true }).catch(() => undefined)
    if (failedWrites.length > 0) throw cannot("write", output, failedWrites[0])
    throw produced ? cannot("write", output, error) : error
  }
}

/**
 * Writes `files`, each at its path relative to `output.path`, into a directory beside it that takes
 * its place once every one is written, so a run that fails part way leaves an earlier run's
 * directory as it was. What `files` throws is rethrown as it is; a failure to write is the
 * output's, worded as `writeOutputFile` words it.
 */
export async function writeOutputDirectory(
  output: OutputArtefact,
  files: Iterable<{ readonly path: string; readonly contents: string }>,
  warn: WarnFn,
): Promise<void> {
  const staging = stagingPath(output.path)
  const written = async (step: () => Promise<unknown>) => {
    try {
      await step()
    } catch (error) {
      throw cannot("write", output, error)
    }
  }
  try {
    await written(() => mkdir(staging, { recursive: true }))
    for (const file of files) {
      const path = join(staging, ...file.path.split("/"))
      await written(async () => {
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, file.contents, "utf8")
      })
    }
    await written(() => swapIn(output, staging, warn))
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

/**
 * Moves the earlier directory aside before `staging` takes its place, and back if that fails, so
 * that no step of the swap loses both. An earlier directory that will not go once the swap is done
 * is left where it was moved, and said.
 */
async function swapIn(output: OutputArtefact, staging: string, warn: WarnFn): Promise<void> {
  const aside = stagingPath(output.path)
  let movedAside: boolean
  try {
    await rename(output.path, aside)
    movedAside = true
  } catch (error) {
    if (!isAbsent(error)) throw error
    movedAside = false
  }
  try {
    await rename(staging, output.path)
  } catch (error) {
    if (movedAside) await rename(aside, output.path).catch(() => undefined)
    throw error
  }
  if (!movedAside) return
  try {
    await rm(aside, { recursive: true, force: true, maxRetries: 3 })
  } catch (error) {
    warn(
      `⚠ aburi ${output.command} wrote ${output.artefact} to ${output.path}, but could not remove the earlier one, moved aside to ${aside}: ${errorMessage(error)}. Remove that directory.`,
    )
  }
}

/**
 * What stands at `output.path`: nothing (or an empty directory), a directory this tool wrote, as
 * `isOurs` reads the opening of its `markerFile`, or anything else.
 */
export async function outputDirectoryOwner(
  output: OutputArtefact,
  markerFile: string,
  isOurs: (opening: string) => boolean,
): Promise<"none" | "ours" | "other"> {
  const stats = await unlessAbsent("read", output, null, () => lstat(output.path))
  if (stats === null) return "none"
  if (!stats.isDirectory()) return "other"
  const entries = await unlessAbsent("list", output, [], () => readdir(output.path))
  if (entries.length === 0) return "none"
  const marker = { ...output, path: join(output.path, markerFile) }
  const opening = await unlessAbsent("read", marker, null, () => readMarkerOpening(marker.path))
  return opening !== null && isOurs(opening) ? "ours" : "other"
}

const MARKER_OPENING_BYTES = 4096

/** As much of the marker file at `path` as tells who wrote it; null where no regular file stands. */
export async function readMarkerOpening(path: string): Promise<string | null> {
  return (await lstat(path)).isFile() ? readOpening(path, MARKER_OPENING_BYTES) : null
}

/** A refusal to write `output`, for `reason`: the caller has something to move first. */
export function refusedOutput(output: OutputArtefact, reason: string): CliError {
  return new CliError(`${describeFailure("write", output)}: ${reason}`, "input-error")
}

export async function removeOutputDirectory(output: OutputArtefact): Promise<void> {
  try {
    await rm(output.path, { recursive: true, force: true })
  } catch (error) {
    throw cannot("remove", output, error)
  }
}

export async function removeOutputFile(output: OutputArtefact): Promise<boolean> {
  return unlessAbsent("remove", output, false, async () => {
    await rm(output.path)
    return true
  })
}

export async function removeOutputFileOpeningWith(
  output: OutputArtefact,
  firstLine: string,
): Promise<boolean> {
  return (await opensWith(output, firstLine)) && (await removeOutputFile(output))
}

export async function listOutputFiles(directory: OutputArtefact): Promise<string[]> {
  return unlessAbsent("list", directory, [], async () =>
    (await readdir(directory.path, { withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name),
  )
}

async function opensWith(output: OutputArtefact, firstLine: string): Promise<boolean> {
  const text = await readOutputFileOpening(output, Buffer.byteLength(firstLine) + "\r\n".length)
  if (text === null) return false
  return ["\n", "\r\n"].some((ending) => text.startsWith(`${firstLine}${ending}`))
}

/** The first `bytes` of the file at `output.path`, or fewer where it is shorter; null for none. */
async function readOutputFileOpening(
  output: OutputArtefact,
  bytes: number,
): Promise<string | null> {
  return unlessAbsent("read", output, null, () => readOpening(output.path, bytes))
}

async function readOpening(path: string, bytes: number): Promise<string> {
  const opening = Buffer.alloc(bytes)
  return opening.toString("utf8", 0, await readInto(path, opening))
}

async function readInto(path: string, buffer: Buffer): Promise<number> {
  const handle = await open(path)
  try {
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    return length
  } finally {
    await handle.close()
  }
}

async function unlessAbsent<T>(
  step: Step,
  output: OutputArtefact,
  absent: T,
  act: () => Promise<T>,
): Promise<T> {
  try {
    return await act()
  } catch (error) {
    if (isAbsent(error)) return absent
    throw cannot(step, output, error)
  }
}

function isAbsent(error: unknown): boolean {
  const code = errorCode(error)
  return code !== null && ABSENT_ERRNOS.has(code)
}

/**
 * Only the default directory, and only when this run created it, is Aburi's to mark ignored: one
 * that was already there is the user's, and another place may be one they mean to commit. The
 * default is a place, not a spelling, as a schema default must be: naming it in the flag or the
 * config, through a link or in another case, changes nothing.
 */
export async function createOutputDir(
  command: OutputCommand,
  path: string,
  cwd: string,
): Promise<void> {
  let created: string | undefined
  try {
    created = await mkdir(path, { recursive: true })
  } catch (error) {
    throw cannot("write", { command, artefact: "the output directory", path }, error)
  }
  if (created === undefined || !(await samePlace(path, resolveOutputDir(cwd, undefined)))) return
  const gitignore = join(path, ".gitignore")
  try {
    await writeFile(gitignore, OUTPUT_DIR_GITIGNORE, { encoding: "utf8", flag: "wx" })
  } catch (error) {
    // Something put a .gitignore there after the mkdir, and it is not this run's to replace.
    if (errorCode(error) === "EEXIST") return
    // Left in place, the directory would read to every later run as one that was already there.
    await rm(created, { recursive: true, force: true }).catch(() => undefined)
    throw cannot(
      "write",
      { command, artefact: "the output directory's .gitignore", path: gitignore },
      error,
    )
  }
}

export function outputIsADirectory(output: OutputArtefact): CliError {
  return new CliError(
    `${describeFailure("write", output)}: ${isADirectory(OUTPUT_FLAG[output.command])}`,
    "input-error",
  )
}

function cannot(step: Step, output: OutputArtefact, error: unknown): CliError {
  const prefix = describeFailure(step, output)
  const detail = errorMessage(error)
  const remedy = unusablePath(error, OUTPUT_FLAG[output.command], step)
  if (remedy === null) {
    return new CliError(`${prefix}: ${detail}`, "runtime-error", { cause: error })
  }
  return new CliError(`${prefix}: ${remedy} (${detail})`, "input-error", { cause: error })
}

function describeFailure(step: Step, { command, artefact, path }: OutputArtefact): string {
  return step === "write"
    ? `aburi ${command} could not write ${artefact} to ${path}`
    : `aburi ${command} could not ${step} ${artefact} at ${path}`
}

function unusablePath(
  error: unknown,
  flag: "--output" | "--output-dir",
  step: Step,
): string | null {
  switch (errorCode(error)) {
    case "EEXIST":
    case "ENOTDIR":
      return flag === "--output"
        ? "a file stands where one of its parent directories would go. Remove that file, or pass --output <path> elsewhere."
        : `a file stands where the directory would go. Remove that file, or point ${OUTPUT_DIR_SOURCES} elsewhere.`
    case "EISDIR":
    case "ERR_FS_EISDIR":
      return step === "write"
        ? isADirectory(flag)
        : `a directory stands where an earlier run's file would be. Remove it, or point ${OUTPUT_DIR_SOURCES} elsewhere.`
    default:
      return null
  }
}

function isADirectory(flag: "--output" | "--output-dir"): string {
  return flag === "--output"
    ? "that path is a directory. Pass --output <path> naming the file to write."
    : `a directory stands where the file would go. Remove it, or point ${OUTPUT_DIR_SOURCES} elsewhere.`
}
