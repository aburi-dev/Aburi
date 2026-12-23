import { access, constants } from "node:fs/promises"
import { dirname, isAbsolute, resolve } from "node:path"
import { ConfigError, MISSING_FILE_ERRNOS } from "./errors"

/**
 * The names discovery looks for in each directory, the one it takes first ahead. JSONC takes
 * precedence so comments survive a round-trip.
 */
export const CONFIG_FILENAMES: readonly string[] = ["aburi.jsonc", "aburi.json"]

export interface FindConfigOptions {
  cwd?: string
}

export async function findConfig(options: FindConfigOptions = {}): Promise<string | null> {
  const startRaw = options.cwd ?? process.cwd()
  const start = isAbsolute(startRaw) ? startRaw : resolve(process.cwd(), startRaw)

  let dir = start
  while (true) {
    for (const name of CONFIG_FILENAMES) {
      const candidate = resolve(dir, name)
      if (await fileExists(candidate)) return candidate
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** Every config the directory itself holds, in the order discovery takes them: it reads the first. */
export async function configsIn(directory: string): Promise<string[]> {
  const held: string[] = []
  for (const name of CONFIG_FILENAMES) {
    const candidate = resolve(directory, name)
    if (await fileExists(candidate)) held.push(candidate)
  }
  return held
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK)
    return true
  } catch (err: unknown) {
    const errno =
      err !== null &&
      typeof err === "object" &&
      typeof (err as { code?: unknown }).code === "string"
        ? (err as { code: string }).code
        : "unknown"
    if (MISSING_FILE_ERRNOS.has(errno)) return false
    throw new ConfigError(
      `Failed to probe config candidate ${path} (${errno})`,
      { code: "config-read-failed" },
      { cause: err },
    )
  }
}
