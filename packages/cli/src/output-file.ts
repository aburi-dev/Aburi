import { randomUUID } from "node:crypto"
import { writeFileSync } from "node:fs"
import {
  type FileHandle,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { OUTPUT_DIR_GITIGNORE, OUTPUT_DIR_SOURCES, resolveOutputDir } from "./artifact-paths"
import { CliError, errorCode, errorMessage } from "./errors"
import { ABSENT_ERRNOS, samePlace } from "./fs-probe"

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

/** Whether `path` is a file {@link writeOutputFileInChunks} stages a write to `output` in. */
export function isStagingFileOf(output: string, path: string): boolean {
  const name = basename(path)
  return (
    dirname(path) === dirname(output) &&
    name.startsWith(stagingPrefix(output)) &&
    name.endsWith(STAGING_SUFFIX)
  )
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
  const staging = join(
    dirname(output.path),
    `${stagingPrefix(output.path)}${randomUUID()}${STAGING_SUFFIX}`,
  )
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
): Promise<void> {
  const staging = join(dirname(output.path), `.${basename(output.path)}.${randomUUID()}.partial`)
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
    await written(async () => {
      await rm(output.path, { recursive: true, force: true })
      await rename(staging, output.path)
    })
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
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
  const opening = Buffer.alloc(Buffer.byteLength(firstLine) + "\r\n".length)
  const length = await unlessAbsent("read", output, null, () => readInto(output.path, opening))
  if (length === null) return false
  const text = opening.toString("utf8", 0, length)
  return ["\n", "\r\n"].some((ending) => text.startsWith(`${firstLine}${ending}`))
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
    const code = errorCode(error)
    if (code !== null && ABSENT_ERRNOS.has(code)) return absent
    throw cannot(step, output, error)
  }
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
