import { constants } from "node:fs"
import { access, stat } from "node:fs/promises"
import { resolve } from "node:path"
import { CliError, errorCode, errorMessage } from "./errors"
import { ABSENT_ERRNOS } from "./fs-probe"

/** `requested` resolved against `startedIn`, once it names a directory a run can be started in. */
export async function workingDirectory(startedIn: string, requested: string): Promise<string> {
  const directory = resolve(startedIn, requested)
  const fault = await directoryFault(directory)
  if (fault !== null) throw new CliError(`--cwd ${directory} ${fault}.`, "input-error")
  return directory
}

async function directoryFault(path: string): Promise<string | null> {
  try {
    if (!(await stat(path)).isDirectory()) return "is not a directory"
    // A directory the process may not enter stats as one all the same.
    await access(path, constants.R_OK | constants.X_OK)
    return null
  } catch (error) {
    const code = errorCode(error)
    if (code !== null && ABSENT_ERRNOS.has(code)) return "does not exist"
    return `cannot be read: ${errorMessage(error)}`
  }
}
