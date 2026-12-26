import { readdirSync } from "node:fs"
import { join } from "node:path"

const BEYOND_ASCII = /\P{ASCII}/u

/** Whether the disk, or a git tree, may hold `path` decomposed, where the IR composes its accents. */
export function mayBeSpelledOtherwise(path: string): boolean {
  return BEYOND_ASCII.test(path)
}

/** `file`, an IR path, as the disk spells it under `root`, in native separators. */
export function spelledOnDisk(root: string, file: string): string {
  return file.split("/").reduce((directory, segment) => {
    if (!mayBeSpelledOtherwise(segment)) return join(directory, segment)
    const entries = entriesOf(join(root, directory))
    const entry = entries.includes(segment)
      ? segment
      : entries.find((name) => name.normalize("NFC") === segment)
    return join(directory, entry ?? segment)
  }, "")
}

function entriesOf(directory: string): string[] {
  try {
    return readdirSync(directory)
  } catch {
    return []
  }
}
