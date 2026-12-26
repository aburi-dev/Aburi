import { compareBy } from "@aburi/core"
import type { IR, ModuleDirectiveChange } from "@aburi/types"
import { type AbsentSide, type LossSides, lostCounterpart } from "./components"
import type { SymbolPair } from "./match"

/**
 * The modules whose directives are not what they were. A file one side alone holds is no change of
 * a module, and its Symbols say it came or went; one that holds no Symbol on either side, as a
 * barrel does not, has nothing else to say so, and is listed.
 */
export function moduleDirectiveChanges(
  baseIR: IR,
  headIR: IR,
  pairs: readonly SymbolPair[],
  sides: LossSides,
): ModuleDirectiveChange[] {
  // A document that predates the list says nothing of any file's directives.
  if (baseIR.moduleDirectives === undefined || headIR.moduleDirectives === undefined) return []
  const written = { base: directivesByFile(baseIR), head: directivesByFile(headIR) }
  const declaring = { base: declaringFiles(sides, "base"), head: declaringFiles(sides, "head") }
  const holds = (side: AbsentSide, file: string | null): boolean =>
    file !== null && (written[side].has(file) || declaring[side].has(file))
  return pairFiles(written, movedFiles(pairs, holds, sides), sides)
    .filter(({ base, head }) => {
      if (base !== null && lostCounterpart(base, "head", sides) !== undefined) return false
      if (head !== null && lostCounterpart(head, "base", sides) !== undefined) return false
      if (holds("base", base) && holds("head", head)) return true
      return ![base, head].some(
        (file) => file !== null && (declaring.base.has(file) || declaring.head.has(file)),
      )
    })
    .flatMap(({ base, head }): ModuleDirectiveChange[] => {
      const before = (base === null ? undefined : written.base.get(base)) ?? []
      const after = (head === null ? undefined : written.head.get(head)) ?? []
      const added = after.filter((directive) => !before.includes(directive))
      const removed = before.filter((directive) => !after.includes(directive))
      const file = head ?? base
      if (file === null || added.length + removed.length === 0) return []
      const baseFile = base === null || base === file ? {} : { baseFile: base }
      return [{ file, ...baseFile, added, removed }]
    })
    .sort(compareBy(({ file }) => file))
}

type BySide<T> = Readonly<Record<AbsentSide, T>>
type Directives = ReadonlyMap<string, readonly string[]>

function directivesByFile({ moduleDirectives = [] }: IR): Directives {
  return new Map(moduleDirectives.map(({ file, directives }) => [file, directives]))
}

function declaringFiles(sides: LossSides, side: AbsentSide): ReadonlySet<string> {
  return new Set(sides[side].symbolFiles.values())
}

/** One module on each side, null where the side has none. */
interface FilePair {
  readonly base: string | null
  readonly head: string | null
}

function pairFiles(
  written: BySide<Directives>,
  moved: ReadonlyMap<string, string>,
  { renames }: LossSides,
): FilePair[] {
  const cameFrom = new Map([...moved].map(([base, head]) => [head, base]))
  const pairs: FilePair[] = []
  const paired = new Set<string>()
  for (const base of written.base.keys()) {
    const goneTo = renames.baseToHead.get(base) ?? moved.get(base)
    // Another file may stand at the path of one that moved here from elsewhere.
    const head = goneTo ?? (cameFrom.has(base) || renames.headToBase.has(base) ? null : base)
    pairs.push({ base, head })
    if (head !== null) paired.add(head)
  }
  for (const head of written.head.keys()) {
    if (paired.has(head)) continue
    const from = renames.headToBase.get(head)?.[0] ?? cameFrom.get(head)
    pairs.push({ base: from ?? (goesElsewhere(head, moved, renames) ? null : head), head })
  }
  return pairs
}

function goesElsewhere(
  base: string,
  moved: ReadonlyMap<string, string>,
  renames: LossSides["renames"],
): boolean {
  return moved.has(base) || renames.baseToHead.has(base)
}

/**
 * By base file, the new head file every one of its Symbols went to. Two documents alone say nothing
 * of renames, and a module is often renamed as it gains a directive (`form.client.tsx`). A module
 * only some of whose Symbols another holds now was taken apart, not moved.
 */
function movedFiles(
  pairs: readonly SymbolPair[],
  holds: (side: AbsentSide, file: string) => boolean,
  { base: baseSide, renames }: LossSides,
): ReadonlyMap<string, string> {
  const wentTo = new Map<string, string>()
  for (const { base, head } of pairs) wentTo.set(base.id, head.source.file)
  const targets = new Map<string, Set<string | undefined>>()
  for (const [id, from] of baseSide.symbolFiles) {
    if (holds("head", from) || renames.baseToHead.has(from)) continue
    targets.set(from, (targets.get(from) ?? new Set()).add(wentTo.get(id)))
  }
  const moved = new Map<string, string>()
  for (const [from, [to, ...others]] of targets) {
    if (to === undefined || others.length > 0) continue
    if (!holds("base", to) && !renames.headToBase.has(to)) moved.set(from, to)
  }
  return moved
}
