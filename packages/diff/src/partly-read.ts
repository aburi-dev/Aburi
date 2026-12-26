import { compareCodeUnit } from "@aburi/core"
import type { IR, PartialReading, PartlyReadChange, PartlyReadFile } from "@aburi/types"
import { type AbsentSide, type LossSides, lostCounterpart } from "./components"

/**
 * The files one side or both read in part, but for those both read from the same text: what a side
 * misses of a file can hold a change only where the file changed.
 */
export function partlyReadChanges(baseIR: IR, headIR: IR, sides: LossSides): PartlyReadChange[] {
  // A document that predates the list may have read any file in part, the same text included.
  if (baseIR.stats.partlyReadFiles === undefined || headIR.stats.partlyReadFiles === undefined) {
    return []
  }
  const { baseToHead, headToBase } = sides.renames
  const head = new Map(headIR.stats.partlyReadFiles.map((file) => [file.path, file]))
  const changes: PartlyReadChange[] = []
  const paired = new Set<string>()
  const baseOnly = new Map<PartlyReadFile, PartlyReadChange>()
  for (const before of baseIR.stats.partlyReadFiles) {
    const path = baseToHead.get(before.path) ?? before.path
    const after = head.get(path)
    paired.add(path)
    if (after?.contentHash === before.contentHash) continue
    const change: PartlyReadChange = {
      path,
      ...(path === before.path ? {} : { basePath: before.path }),
      base: readingOf(before),
      head: after === undefined ? skippedBy("head", before.path, sides) : readingOf(after),
    }
    if (change.head === null) baseOnly.set(before, change)
    else changes.push(change)
  }
  const headOnly = new Map<PartlyReadFile, PartlyReadChange>()
  for (const [path, after] of head) {
    if (paired.has(path)) continue
    const [basePath] = headToBase.get(path) ?? []
    const change: PartlyReadChange = {
      path,
      ...(basePath === undefined ? {} : { basePath }),
      base: skippedBy("base", path, sides),
      head: readingOf(after),
    }
    if (change.base === null) headOnly.set(after, change)
    else changes.push(change)
  }
  leaveOutMoved(baseOnly, headOnly)
  return [...changes, ...baseOnly.values(), ...headOnly.values()].sort(
    (a, b) =>
      compareCodeUnit(a.path, b.path) ||
      compareCodeUnit(a.basePath ?? a.path, b.basePath ?? b.path),
  )
}

// Two documents alone say nothing of renames, but one text under two paths is a file that moved.
function leaveOutMoved(
  baseOnly: Map<PartlyReadFile, PartlyReadChange>,
  headOnly: Map<PartlyReadFile, PartlyReadChange>,
): void {
  const movedFrom = new Map<string, PartlyReadFile[]>()
  for (const before of baseOnly.keys()) {
    const alike = movedFrom.get(before.contentHash)
    if (alike === undefined) movedFrom.set(before.contentHash, [before])
    else alike.push(before)
  }
  for (const after of [...headOnly.keys()]) {
    const before = movedFrom.get(after.contentHash)?.pop()
    if (before === undefined) continue
    baseOnly.delete(before)
    headOnly.delete(after)
  }
}

function skippedBy(side: AbsentSide, path: string, sides: LossSides): PartlyReadChange[AbsentSide] {
  const lost = lostCounterpart(path, side, sides)
  return lost === undefined ? null : { skipReason: lost.reason }
}

function readingOf(file: PartlyReadFile): PartialReading {
  return { errorCount: file.errorCount, firstErrorLine: file.firstErrorLine }
}
