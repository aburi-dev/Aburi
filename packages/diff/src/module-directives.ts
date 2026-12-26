import { compareBy, compareCodeUnit, stringArraysEqual } from "@aburi/core"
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
  const declared = (file: string | null): boolean =>
    file !== null && (declaring.base.has(file) || declaring.head.has(file))
  const isKnown = (file: string, absentFrom: AbsentSide): boolean =>
    lostCounterpart(file, absentFrom, sides) === undefined
  return pairFiles(written, movedFiles(pairs, holds, sides), sides)
    .flatMap(({ bases, head }): ModuleDirectiveChange[] => {
      if (head !== null && !isKnown(head, "base")) return []
      const read = bases.filter((file) => isKnown(file, "head"))
      if (read.length < bases.length && read.length === 0) return []
      const held = read.filter((file) => holds("base", file))
      const was = held.length > 0 ? held : read.slice(0, 1)
      const compared = held.length > 0 && holds("head", head)
      if (!compared && [...was, head].some(declared)) return []
      return changeOf(was, head, written)
    })
    .sort(compareBy(({ file }) => file))
}

/** Of a module several were merged into, what any of them opened with and it does not, and the reverse. */
function changeOf(
  bases: readonly string[],
  head: string | null,
  written: BySide<Directives>,
): ModuleDirectiveChange[] {
  const after = (head === null ? undefined : written.head.get(head)) ?? []
  const was = bases.map((file) => ({ file, directives: written.base.get(file) ?? [] }))
  const before = was.length > 0 ? was.map(({ directives }) => directives) : [[]]
  const added = after.filter((directive) => before.some((each) => !each.includes(directive)))
  const removed = [...new Set(before.flat())]
    .filter((directive) => !after.includes(directive))
    .sort(compareCodeUnit)
  const changed = was.find(({ directives }) => !stringArraysEqual(directives, after))
  const file = head ?? changed?.file
  if (file === undefined || added.length + removed.length === 0) return []
  const baseFile = changed === undefined || changed.file === file ? {} : { baseFile: changed.file }
  return [{ file, ...baseFile, added, removed }]
}

type BySide<T> = Readonly<Record<AbsentSide, T>>
type Directives = ReadonlyMap<string, readonly string[]>

function directivesByFile({ moduleDirectives = [] }: IR): Directives {
  return new Map(moduleDirectives.map(({ file, directives }) => [file, directives]))
}

function declaringFiles(sides: LossSides, side: AbsentSide): ReadonlySet<string> {
  return new Set(sides[side].symbolFiles.values())
}

/** The files of the base that are one module of the head, null where the head has none. */
interface FilePair {
  readonly bases: readonly string[]
  readonly head: string | null
}

function pairFiles(
  written: BySide<Directives>,
  moved: ReadonlyMap<string, string>,
  { renames }: LossSides,
): FilePair[] {
  const cameFrom = new Map<string, string[]>()
  for (const [base, head] of moved) cameFrom.set(head, [...(cameFrom.get(head) ?? []), base])
  const origins = (file: string) => renames.headToBase.get(file) ?? cameFrom.get(file)
  const destination = (file: string) => renames.baseToHead.get(file) ?? moved.get(file)
  const pairs: FilePair[] = []
  const heads = new Set(written.head.keys())
  for (const base of written.base.keys()) {
    // Another file may stand at the path of one that moved here from elsewhere.
    const head = destination(base) ?? (origins(base) === undefined ? base : null)
    if (head === null) pairs.push({ bases: [base], head })
    else heads.add(head)
  }
  for (const head of heads) {
    const own = destination(head) === undefined ? [head] : []
    pairs.push({ bases: origins(head) ?? own, head })
  }
  return pairs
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
