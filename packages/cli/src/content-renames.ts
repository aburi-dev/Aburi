import { posix } from "node:path"
import { groupBy } from "@aburi/core"
import type { GitRenameMap } from "@aburi/diff"

/**
 * The files moved between two scans, read off their texts' hashes where no revision names them: a
 * path only `before` holds goes with one only `after` holds that has the same text, one of the same
 * basename ahead of any other. A file edited as it moved pairs with none.
 */
export function renamesByContent(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): GitRenameMap {
  const gone = new Set(pathsMissingFrom(after, before))
  const added = new Set(pathsMissingFrom(before, after))
  const renames = new Map<string, string>()
  const pairWhere = (keyOf: (path: string, hash: string | undefined) => string | undefined) => {
    const targets = groupBy(added, (path) => keyOf(path, after.get(path)))
    for (const from of gone) {
      const to = targets.get(keyOf(from, before.get(from)))?.shift()
      if (to === undefined) continue
      renames.set(from, to)
      gone.delete(from)
      added.delete(to)
    }
  }
  pairWhere((path, hash) => `${hash}/${posix.basename(path)}`)
  pairWhere((_, hash) => hash)
  return renames
}

/** In path order, so that which of several files of one text pair is no accident of a scan's order. */
function pathsMissingFrom(
  other: ReadonlyMap<string, string>,
  side: ReadonlyMap<string, string>,
): string[] {
  return [...side.keys()].filter((path) => !other.has(path)).sort()
}
