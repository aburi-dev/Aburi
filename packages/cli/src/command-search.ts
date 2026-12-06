import { constants } from "node:fs"
import { access, stat } from "node:fs/promises"
import { delimiter, join } from "node:path"

/** Where a spawned command is looked for, as the shell would look for it. */
export interface CommandSearch {
  readonly directories: readonly string[]
  /** The endings a command may carry: Windows' `PATHEXT`, or the bare name elsewhere. */
  readonly extensions: readonly string[]
}

const WINDOWS_EXTENSIONS = ".COM;.EXE;.BAT;.CMD"

export function commandSearchOf(env: NodeJS.ProcessEnv): CommandSearch {
  const windows = process.platform === "win32"
  // Windows reads its variables whatever their case, which an object handed in as `env` does not.
  const read = (name: string): string | undefined =>
    windows ? Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1] : env[name]
  return {
    directories: (read("PATH") ?? "").split(delimiter).filter((directory) => directory !== ""),
    extensions: windows
      ? (read("PATHEXT") ?? WINDOWS_EXTENSIONS).split(";").filter((extension) => extension !== "")
      : [""],
  }
}

/** The file `command` runs from: the first of `search`'s directories, then `also`'s, to hold it. */
export async function findCommand(
  command: string,
  search: CommandSearch,
  also: readonly string[] = [],
): Promise<string | null> {
  for (const directory of [...search.directories, ...also]) {
    for (const extension of search.extensions) {
      const candidate = join(directory, `${command}${extension}`)
      if (await isRunnable(candidate)) return candidate
    }
  }
  return null
}

async function isRunnable(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false
    await access(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}
