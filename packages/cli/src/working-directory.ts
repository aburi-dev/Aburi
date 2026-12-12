import { accessSync, constants, opendirSync, realpathSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { CliError, errorCode, errorMessage } from "./errors"
import { ABSENT_ERRNOS } from "./fs-probe"

/** What keeps a run from starting in a directory. */
export interface DirectoryFault {
  /** Said of the path, after it: `does not exist`, `is not a directory`, `cannot be read (EACCES)`. */
  readonly said: string
  /**
   * `true` when the path names no directory the process may use, `false` when the filesystem
   * failed to answer (an I/O error, too many open files) and the path may be sound.
   */
  readonly ofPath: boolean
  readonly cause?: unknown
}

// The errors a path earns on its own, whatever the state of the filesystem holding it.
const REFUSED_ERRNOS: ReadonlySet<string> = new Set(["EACCES", "EPERM", "ELOOP", "ENAMETOOLONG"])

/** What keeps a run from starting in `path`; `null` when it is a directory the process may list and enter. */
export function directoryFault(path: string): DirectoryFault | null {
  try {
    if (!statSync(path).isDirectory()) return { said: "is not a directory", ofPath: true }
    // Listing and entering are separate permissions, and `access` ignores the ACLs Windows grants listing by.
    opendirSync(path).closeSync()
    accessSync(path, constants.X_OK)
    return null
  } catch (error) {
    return faultOf(error)
  }
}

function faultOf(error: unknown): DirectoryFault {
  const code = errorCode(error)
  if (code !== null && ABSENT_ERRNOS.has(code)) {
    return { said: "does not exist", ofPath: true, cause: error }
  }
  return {
    said: code === null ? `cannot be read: ${errorMessage(error)}` : `cannot be read (${code})`,
    ofPath: code !== null && REFUSED_ERRNOS.has(code),
    cause: error,
  }
}

/**
 * `requested` resolved against `startedIn` and through any link on the way, as `cd` leaves it. A
 * path at fault throws an exit-2 `CliError` naming it and the fault; a filesystem that fails to
 * answer, an exit-1 one.
 */
export function workingDirectory(startedIn: string, requested: string): string {
  const directory = resolve(startedIn, requested)
  const fault = directoryFault(directory)
  if (fault !== null) throw cwdError(directory, fault)
  try {
    return realpathSync(directory)
  } catch (error) {
    throw cwdError(directory, faultOf(error))
  }
}

function cwdError(directory: string, fault: DirectoryFault): CliError {
  return new CliError(
    `--cwd ${directory} ${fault.said}.`,
    fault.ofPath ? "input-error" : "runtime-error",
    { cause: fault.cause },
  )
}
