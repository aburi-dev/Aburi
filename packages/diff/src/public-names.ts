import { compareCodeUnit, stringArraysEqual } from "@aburi/core"
import type { Component, PublicModule, PublicName, PublicNameChange } from "@aburi/types"
import { type AbsentSide, type LossSides, lostCounterparts } from "./components"

/** What a comparison of public names reads of the rest of the diff. */
export interface PublicNamesContext {
  /** By base id, the head id of the Symbol it was paired with. */
  readonly headIds: ReadonlyMap<string, string>
  readonly sides: LossSides
}

/**
 * The names a Component's public modules export on one side alone, or that lead elsewhere. None
 * where a side records no modules, which a Document written before there were any does not say.
 */
export function diffPublicNames(
  base: Component,
  head: Component,
  context: PublicNamesContext,
): PublicNameChange[] {
  if (base.publicModules === undefined || head.publicModules === undefined) return []
  const surfaces = { base: surfaceOf(base), head: surfaceOf(head) }
  const { pairs, headFiles } = pairModules(surfaces, context.sides)
  const comparison: Comparison = {
    ...context,
    surfaces,
    headFiles,
    baseFiles: new Map([...headFiles].map(([from, to]) => [to, from])),
    pairedHeadIds: new Set(context.headIds.values()),
  }
  return pairs
    .flatMap((pair) => compareModules(pair, comparison))
    .sort((a, b) => compareCodeUnit(a.file, b.file) || compareCodeUnit(orderKey(a), orderKey(b)))
}

interface Surface {
  readonly modules: ReadonlyMap<string, PublicModule>
  readonly publicApi: readonly string[]
  /** The modules `publicApi` makes public, less those only another module's name leads to. */
  readonly entries: readonly string[]
}

function surfaceOf({ publicApi = [], publicModules = [] }: Component): Surface {
  const handedOn = new Set(
    publicModules.flatMap(({ names }) => names.flatMap((name) => wholeModuleOf(name) ?? [])),
  )
  return {
    modules: new Map(publicModules.map((module) => [module.file, module])),
    publicApi,
    entries: publicModules
      .map(({ file }) => file)
      .filter((file) => !handedOn.has(file) || publicApi.includes(file)),
  }
}

function wholeModuleOf({ file, member }: PublicName): string | undefined {
  return member === "*" ? file : undefined
}

/** Modules compared as one: a module of each side, or the entry points of either side left over. */
interface ModulePair {
  readonly base: readonly PublicModule[]
  readonly head: readonly PublicModule[]
}

interface PairedModules {
  readonly pairs: readonly ModulePair[]
  /** By base file, the head file it was paired with. */
  readonly headFiles: ReadonlyMap<string, string>
}

/**
 * A module is the one at its path, else the one git says it was renamed to, else the one exported
 * whole under the same name. The entry points left over are compared together, since a package that
 * moved its entry point is imported as it was. Any other module left over is public only through a
 * name that is gone or leads elsewhere, which says as much for all it exports.
 */
function pairModules({ base, head }: Comparison["surfaces"], sides: LossSides): PairedModules {
  const headFiles = new Map<string, string>()
  const taken = new Set<string>()
  const pairs: ModulePair[] = []
  const pair = (from: string, to: string | undefined): void => {
    const was = base.modules.get(from)
    const is = to === undefined ? undefined : head.modules.get(to)
    if (was === undefined || is === undefined || headFiles.has(from) || taken.has(is.file)) return
    headFiles.set(from, is.file)
    taken.add(is.file)
    pairs.push({ base: [was], head: [is] })
  }
  for (const file of base.modules.keys()) pair(file, file)
  for (const file of base.modules.keys()) pair(file, sides.renames.baseToHead.get(file))
  const left = {
    base: base.entries.filter((file) => !headFiles.has(file)),
    head: head.entries.filter((file) => !taken.has(file)),
  }
  if (left.base.length === 1 && left.head.length === 1) pair(left.base[0] ?? "", left.head[0])
  else if (left.base.length + left.head.length > 0) {
    pairs.push({
      base: left.base.flatMap((file) => base.modules.get(file) ?? []),
      head: left.head.flatMap((file) => head.modules.get(file) ?? []),
    })
  }
  // An array's iteration takes in what is added to it on the way.
  for (const { base: from, head: to } of pairs) {
    const wholes = new Map(to.flatMap(({ names }) => names).map((n) => [n.name, wholeModuleOf(n)]))
    for (const name of from.flatMap(({ names }) => names)) {
      const file = wholeModuleOf(name)
      if (file !== undefined) pair(file, wholes.get(name.name))
    }
  }
  return { pairs, headFiles }
}

interface Comparison extends PublicNamesContext {
  readonly surfaces: { readonly base: Surface; readonly head: Surface }
  readonly headFiles: PairedModules["headFiles"]
  /** `headFiles`, by head file. */
  readonly baseFiles: ReadonlyMap<string, string>
  readonly pairedHeadIds: ReadonlySet<string>
}

/** A name with the module that exports it. */
interface Exported {
  readonly file: string
  readonly name: PublicName
}

function compareModules(pair: ModulePair, comparison: Comparison): PublicNameChange[] {
  const { sides } = comparison
  const before = exportsByKey(pair.base, (file) => headPathOf(file, comparison))
  const after = exportsByKey(pair.head, (file) => file)
  const changes: PublicNameChange[] = []
  for (const [key, was] of before) {
    const is = after.get(key)
    if (is !== undefined) {
      if (leadAlike(was.name, is.name, comparison)) continue
      const unread = [
        ...lostAmong([was.name], "base", sides),
        ...lostAmong([is.name], "head", sides),
      ]
      changes.push({
        ...modulePaths(was.file, is.file),
        before: was.name,
        after: is.name,
        ...unlessEmpty(unread),
      })
      continue
    }
    changes.push({
      ...modulePaths(was.file, comparison.headFiles.get(was.file)),
      before: was.name,
      ...unlessEmpty([
        ...lostStars([was.name], "base", sides),
        ...unreadBeyond(was.file, "head", pair.head, comparison),
      ]),
    })
  }
  for (const [key, is] of after) {
    if (before.has(key)) continue
    const unread = [
      ...lostStars([is.name], "head", sides),
      ...unreadBeyond(is.file, "base", pair.base, comparison),
    ]
    const newSymbols = unread.length === 0 && leadsToNewSymbols(is.name, comparison)
    changes.push({
      ...modulePaths(comparison.baseFiles.get(is.file), is.file),
      after: is.name,
      ...(newSymbols ? { newSymbols } : {}),
      ...unlessEmpty(unread),
    })
  }
  return changes
}

function modulePaths(
  base: string | undefined,
  head: string | undefined,
): Pick<PublicNameChange, "file" | "baseFile"> {
  const file = head ?? base ?? ""
  return base === undefined || base === file ? { file } : { file, baseFile: base }
}

function unlessEmpty(unread: readonly string[]): Pick<PublicNameChange, "unread"> {
  return unread.length === 0 ? {} : { unread: [...new Set(unread)].sort(compareCodeUnit) }
}

/** By what tells one export of a module from another, a star export by the module it stands for. */
function exportsByKey(
  modules: readonly PublicModule[],
  headPath: (file: string) => string,
): Map<string, Exported> {
  const exported = new Map<string, Exported>()
  for (const { file, names } of modules) {
    for (const name of names) {
      const from = name.file === undefined ? (name.package ?? "") : `./${headPath(name.file)}`
      const key = name.name === "*" ? `*\0${from}` : name.name
      if (!exported.has(key)) exported.set(key, { file, name })
    }
  }
  return exported
}

function headPathOf(baseFile: string, { headFiles, sides }: Comparison): string {
  return headFiles.get(baseFile) ?? sides.renames.baseToHead.get(baseFile) ?? baseFile
}

function leadAlike(before: PublicName, after: PublicName, comparison: Comparison): boolean {
  if (before.typeOnly !== after.typeOnly) return false
  // A side the scan could not follow the name on says nothing of where it leads.
  if (!isFollowed(before) || !isFollowed(after)) return true
  const symbols = (before.symbols ?? []).map((id) => comparison.headIds.get(id) ?? id)
  const file = before.file === undefined ? undefined : headPathOf(before.file, comparison)
  return (
    stringArraysEqual(symbols.sort(compareCodeUnit), after.symbols ?? []) &&
    before.package === after.package &&
    (file === after.file || before.file === after.file) &&
    before.member === after.member
  )
}

function isFollowed({ symbols, file, package: from }: PublicName): boolean {
  return symbols !== undefined || file !== undefined || from !== undefined
}

function leadsToNewSymbols({ symbols = [] }: PublicName, { pairedHeadIds }: Comparison): boolean {
  return symbols.length > 0 && symbols.every((id) => !pairedHeadIds.has(id))
}

/**
 * The files `side` did not read that a name the other side's `file` exports may still come
 * through there: a star export of the modules it was compared with, or, where that is no one
 * module, `file` itself and the entry points the other side does not name.
 */
function unreadBeyond(
  file: string,
  side: AbsentSide,
  comparedWith: readonly PublicModule[],
  { surfaces, sides }: Comparison,
): string[] {
  const lost = lostStars(
    comparedWith.flatMap(({ names }) => names),
    side,
    sides,
  )
  if (comparedWith.length === 1) return lost
  const other = surfaces[side === "base" ? "head" : "base"]
  const { modules, publicApi } = surfaces[side]
  return [
    ...lost,
    ...lostCounterparts(file, side, sides).map(({ path }) => path),
    ...publicApi.filter(
      (entry) => MODULE_PATH.test(entry) && !modules.has(entry) && !other.publicApi.includes(entry),
    ),
  ]
}

/** An entry of `publicApi` that is one file of a language whose modules export by name. */
const MODULE_PATH = /^[^*?[\]{}!#]+\.[cm]?[jt]sx?$/

/** A star export of a file `side` found and did not read stands for names the other side lists. */
function lostStars(names: readonly PublicName[], side: AbsentSide, sides: LossSides): string[] {
  return lostAmong(
    names.filter(({ name }) => name === "*"),
    side,
    sides,
  )
}

function lostAmong(
  names: readonly PublicName[],
  side: AbsentSide,
  { [side]: { lostFiles } }: LossSides,
): string[] {
  return names.flatMap(({ file }) => (file !== undefined && lostFiles.has(file) ? [file] : []))
}

function orderKey({ before, after }: PublicNameChange): string {
  const name = after ?? before
  return `${name?.name}\0${name?.package ?? ""}\0${name?.file ?? ""}`
}
