import { readFile, stat } from "node:fs/promises"
import { join } from "node:path"

/** A file system error that says the entry is not there, rather than that it could not be read. */
export function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === "ENOENT" || code === "ENOTDIR"
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// Reads run at once, so which fails first is timing; taking their outcomes in order makes the
// failure reported the first read's.
export function settledValue<T>(outcome: PromiseSettledResult<T>): T {
  if (outcome.status === "rejected") throw outcome.reason
  return outcome.value
}

/** A workspace file's text, or null where it is not there; any other failure throws. */
export async function readText(workspaceRoot: string, file: string): Promise<string | null> {
  try {
    return await readFile(join(workspaceRoot, file), "utf8")
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

/** Which files a workspace holds, each looked for once. */
export class FilePresence {
  readonly #workspaceRoot: string
  readonly #found = new Map<string, Promise<boolean>>()

  constructor(workspaceRoot: string) {
    this.#workspaceRoot = workspaceRoot
  }

  /** Whether `file`, a path from the workspace root, is there; throws where that cannot be told. */
  holds(file: string): Promise<boolean> {
    let found = this.#found.get(file)
    if (found === undefined) {
      found = stat(join(this.#workspaceRoot, file)).then(
        (stats) => stats.isFile(),
        (error: unknown) => {
          if (isMissing(error)) return false
          throw new Error(`Whether ${file} exists could not be told: ${describeError(error)}`, {
            cause: error,
          })
        },
      )
      this.#found.set(file, found)
    }
    return found
  }
}
