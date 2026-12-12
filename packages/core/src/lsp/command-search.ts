import { accessSync, constants, statSync } from "node:fs"
import { join } from "node:path"
import { platform as hostPlatform } from "node:process"

/** The directories, and the endings, a command is looked for in. */
export interface CommandSearch {
  readonly directories: readonly string[]
  /** The endings a command may carry: Windows' `PATHEXT`, or the bare name elsewhere. */
  readonly extensions: readonly string[]
  /** Whether a file needs the execute permission to count, as it does everywhere but Windows. */
  readonly executeBit: boolean
}

const WINDOWS_EXTENSIONS = ".COM;.EXE;.BAT;.CMD"

/** `PATH`, and on Windows `PATHEXT`, as `env` holds them on `os`. */
export function commandSearchOf(
  env: NodeJS.ProcessEnv,
  os: NodeJS.Platform = hostPlatform,
): CommandSearch {
  const windows = os === "win32"
  // Windows reads its variables whatever their case, which an object handed in as `env` does not.
  const read = (name: string): string | undefined =>
    windows ? Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1] : env[name]
  const path = read("PATH") ?? ""
  return {
    directories: (windows ? windowsEntries(path) : path.split(":")).filter(
      (directory) => directory !== "",
    ),
    extensions: windows
      ? (read("PATHEXT") ?? WINDOWS_EXTENSIONS).split(";").filter((extension) => extension !== "")
      : [""],
    executeBit: !windows,
  }
}

// Windows reads a `;` between quotes as part of a directory, and drops the quotes.
function windowsEntries(path: string): string[] {
  const entries: string[] = []
  let entry = ""
  let quoted = false
  for (const char of path) {
    if (char === '"') quoted = !quoted
    else if (char === ";" && !quoted) {
      entries.push(entry)
      entry = ""
    } else entry += char
  }
  entries.push(entry)
  return entries
}

/**
 * Where a language server is looked for: the workspace root's installed commands, as a package
 * manager's scripts find them, then `search`'s directories.
 */
export function serverCommandSearch(workspaceRoot: string, search: CommandSearch): CommandSearch {
  return {
    ...search,
    directories: [join(workspaceRoot, "node_modules", ".bin"), ...search.directories],
  }
}

/**
 * The file a bare `command` runs from, the first of `search`'s directories to hold it with one of
 * its endings, or with none where it already carries one. `null` for a command that is a path.
 */
export function findCommand(command: string, search: CommandSearch): string | null {
  if (isPath(command)) return null
  const upper = command.toUpperCase()
  const carried = search.extensions.some(
    (extension) => extension !== "" && upper.endsWith(extension.toUpperCase()),
  )
  const names = carried ? [command] : search.extensions.map((extension) => `${command}${extension}`)
  for (const directory of search.directories) {
    for (const name of names) {
      const candidate = join(directory, name)
      if (isRunnable(candidate, search.executeBit)) return candidate
    }
  }
  return null
}

export function isPath(command: string): boolean {
  return command.includes("/") || command.includes("\\")
}

function isRunnable(path: string, executeBit: boolean): boolean {
  try {
    if (statSync(path, { throwIfNoEntry: false })?.isFile() !== true) return false
    if (executeBit) accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}
