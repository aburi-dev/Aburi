import { compareCodeUnit } from "@aburi/core"
import type { IR, PartialReading, PartlyReadChange, PartlyReadFile } from "@aburi/types"
import type { RenameDirections } from "./components"

/**
 * The files one side or both read in part, but for those both read from the same text: what a side
 * misses of a file can hold a change only where the file changed.
 */
export function partlyReadChanges(
  baseIR: IR,
  headIR: IR,
  renames: RenameDirections,
): PartlyReadChange[] {
  const base = byPath(baseIR)
  const head = byPath(headIR)
  const changes: PartlyReadChange[] = []
  const paired = new Set<string>()
  for (const [basePath, before] of base) {
    const path = renames.baseToHead.get(basePath) ?? basePath
    const after = head.get(path)
    paired.add(path)
    if (after?.contentHash === before.contentHash) continue
    changes.push({
      path,
      ...(path === basePath ? {} : { basePath }),
      base: readingOf(before),
      head: readingOf(after),
    })
  }
  for (const [path, after] of head) {
    if (paired.has(path)) continue
    const [basePath] = renames.headToBase.get(path) ?? []
    changes.push({
      path,
      ...(basePath === undefined ? {} : { basePath }),
      base: null,
      head: readingOf(after),
    })
  }
  return changes.sort(
    (a, b) =>
      compareCodeUnit(a.path, b.path) ||
      compareCodeUnit(a.basePath ?? a.path, b.basePath ?? b.path),
  )
}

function byPath(ir: IR): Map<string, PartlyReadFile> {
  return new Map((ir.stats.partlyReadFiles ?? []).map((file) => [file.path, file]))
}

function readingOf(file: PartlyReadFile | undefined): PartialReading | null {
  if (file === undefined) return null
  return { errorCount: file.errorCount, firstErrorLine: file.firstErrorLine }
}
