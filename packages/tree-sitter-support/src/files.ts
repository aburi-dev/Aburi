import { readFile } from "node:fs/promises"
import { join } from "node:path"

/** A file system error that says the entry is not there, rather than that it could not be read. */
export function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === "ENOENT" || code === "ENOTDIR"
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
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
