import { compareCodeUnit, namesTypeAlone, publicFilesOf, stringArraysEqual } from "@aburi/core"
import type {
  Component,
  Symbol as IRSymbol,
  PublicModule,
  PublicName,
  PublicNameChange,
} from "@aburi/types"
import { type AbsentSide, type LossSides, lostCounterparts } from "./components"

/** What a comparison of public names reads of the rest of the diff. */
export interface PublicNamesContext {
  /** By base id, the head id of the Symbol it was paired with. */
  readonly headIds: ReadonlyMap<string, string>
  readonly sides: LossSides
  /** By id, the Symbols of each side. */
  readonly symbols: Readonly<Record<AbsentSide, ReadonlyMap<string, IRSymbol>>>
}

/**
 * The names a Component's public modules export on one side alone, or that lead elsewhere. None
 * where a side records no modules, as a Document written before there were any does not; a side
 * that looked and read none records an empty list, and exports nothing the scan can say.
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
  /** Whether `publicApi` makes the file public, where only another module's name may lead to one. */
  readonly isEntry: (file: string) => boolean
}

function surfaceOf({ publicApi = [], publicModules = [] }: Component): Surface {
  const files = publicFilesOf(publicApi)
  return {
    modules: new Map(publicModules.map((module) => [module.file, module])),
    publicApi,
    isEntry: (file) => files.names(file) || files.matches(file),
  }
}

function wholeModuleOf({ file, member }: PublicName): string | undefined {
  return member === "*" ? file : undefined
}

/** Modules compared as one: a module of each side, or the entry points of either side left over. */
interface ModulePair {
  readonly base: readonly PublicModule[]
  readonly head: readonly PublicModule[]
  /** The modules are the entry points neither a path nor a name pairs. */
  readonly leftOver?: true
}

interface PairedModules {
  readonly pairs: readonly ModulePair[]
  /** By base file, the head file it was paired with. */
  readonly headFiles: ReadonlyMap<string, string>
}

/**
 * A module is the one at its path, else the one git says it was renamed to, else the one exported
 * whole under the same name. An entry point the other side found and did not read is compared with
 * nothing. Those left over are compared together, since a package that moved its entry point is
 * imported as it was. Any other module left over is public only through a name that is gone or
 * leads elsewhere, which says as much for all it exports.
 */
function pairModules({ base, head }: Comparison["surfaces"], sides: LossSides): PairedModules {
  const headFiles = new Map<string, string>()
  const taken = new Set<string>()
  const pairs: ModulePair[] = []
  const pair = (from: string, to: string | undefined, leftOver?: true): void => {
    const was = base.modules.get(from)
    const is = to === undefined ? undefined : head.modules.get(to)
    if (was === undefined || is === undefined || headFiles.has(from) || taken.has(is.file)) return
    headFiles.set(from, is.file)
    taken.add(is.file)
    pairs.push({ base: [was], head: [is], ...(leftOver === undefined ? {} : { leftOver }) })
  }
  for (const file of base.modules.keys()) pair(file, file)
  for (const file of base.modules.keys()) pair(file, sides.renames.baseToHead.get(file))
  const isUnreadOn = (side: AbsentSide, { file }: PublicModule): boolean =>
    lostCounterparts(file, side, sides).length > 0
  const left: { base: PublicModule[]; head: PublicModule[] } = { base: [], head: [] }
  for (const module of base.modules.values()) {
    if (headFiles.has(module.file) || !base.isEntry(module.file)) continue
    if (isUnreadOn("head", module)) pairs.push({ base: [module], head: [] })
    else left.base.push(module)
  }
  for (const module of head.modules.values()) {
    if (taken.has(module.file) || !head.isEntry(module.file)) continue
    if (isUnreadOn("base", module)) pairs.push({ base: [], head: [module] })
    else left.head.push(module)
  }
  const [[only, ...others], [successor, ...rivals]] = [left.base, left.head]
  if (only !== undefined && successor !== undefined && others.length + rivals.length === 0) {
    pair(only.file, successor.file, true)
  } else if (left.base.length + left.head.length > 0) pairs.push({ ...left, leftOver: true })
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
  const alike = (was: Exported, is: Exported): boolean => leadAlike(was.name, is.name, comparison)
  const changes: PublicNameChange[] = []
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const [had, has] = [before.get(key) ?? [], after.get(key) ?? []]
    // Entry points compared together may each export the name, `default` above all.
    const gone = had.filter((was) => !has.some((is) => alike(was, is)))
    const come = has.filter((is) => !had.some((was) => alike(was, is)))
    for (const [index, was] of gone.entries()) {
      const is = come[index]
      if (is === undefined) changes.push(...lost(was, pair, comparison))
      else {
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
      }
    }
    for (const is of come.slice(gone.length)) changes.push(...gained(is, pair, comparison))
  }
  return changes
}

function lost(was: Exported, pair: ModulePair, comparison: Comparison): PublicNameChange[] {
  if (isPassedOnBy(pair.head, was.name, "base", comparison)) return []
  return [
    {
      ...modulePaths(was.file, comparison.headFiles.get(was.file)),
      before: was.name,
      ...unlessEmpty([
        ...lostStars([was.name], "base", comparison.sides),
        ...unreadBeyond(was.file, "head", pair, comparison),
      ]),
    },
  ]
}

function gained(is: Exported, pair: ModulePair, comparison: Comparison): PublicNameChange[] {
  if (isPassedOnBy(pair.base, is.name, "head", comparison)) return []
  const unread = [
    ...lostStars([is.name], "head", comparison.sides),
    ...unreadBeyond(is.file, "base", pair, comparison),
  ]
  const newSymbols = unread.length === 0 && leadsToNewSymbols(is.name, comparison)
  return [
    {
      ...modulePaths(comparison.baseFiles.get(is.file), is.file),
      after: is.name,
      ...(newSymbols ? { newSymbols } : {}),
      ...unlessEmpty(unread),
    },
  ]
}

/**
 * Whether a star export of `modules` passes on a name the other side, `side`, takes from the same
 * module by name: `export { z } from "zod"` and `export * from "zod"` both give an importer `z`.
 */
function isPassedOnBy(
  modules: readonly PublicModule[],
  name: PublicName,
  side: AbsentSide,
  comparison: Comparison,
): boolean {
  if (name.member !== undefined || NOT_PASSED_ON.has(name.name)) return false
  const originOf = ({ package: from, file }: PublicName, on: AbsentSide): string | undefined =>
    from ?? (file !== undefined && on === "base" ? headPathOf(file, comparison) : file)
  const origin = originOf(name, side)
  return (
    origin !== undefined &&
    modules.some(({ names }) =>
      names.some(
        (star) =>
          star.name === "*" &&
          originOf(star, OTHER_SIDE[side]) === origin &&
          (star.typeOnly !== true || name.typeOnly === true),
      ),
    )
  )
}

const OTHER_SIDE = { base: "head", head: "base" } as const satisfies Record<AbsentSide, AbsentSide>

/** What `export *` leaves out, and a star export itself, which its own module tells from another. */
const NOT_PASSED_ON: ReadonlySet<string> = new Set(["default", "export=", "*"])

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
): Map<string, Exported[]> {
  const exported = new Map<string, Exported[]>()
  const seen = new Set<string>()
  for (const { file, names } of modules) {
    for (const name of names) {
      const whole = JSON.stringify(name)
      if (seen.has(whole)) continue
      seen.add(whole)
      const from = name.file === undefined ? (name.package ?? "") : `./${headPath(name.file)}`
      const key = name.name === "*" ? `*\0${from}` : name.name
      const same = exported.get(key)
      if (same === undefined) exported.set(key, [{ file, name }])
      else same.push({ file, name })
    }
  }
  return exported
}

function headPathOf(baseFile: string, { headFiles, sides }: Comparison): string {
  return headFiles.get(baseFile) ?? sides.renames.baseToHead.get(baseFile) ?? baseFile
}

function leadAlike(before: PublicName, after: PublicName, comparison: Comparison): boolean {
  if (!sameUse(before, after, comparison)) return false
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

/**
 * Whether an importer may use the name as the same thing. `typeOnly` is not written on a name that
 * leads to types alone, so a declaration that turned from an interface into a class, or back,
 * moves it on a name exported as a type all along.
 */
function sameUse(before: PublicName, after: PublicName, { symbols }: Comparison): boolean {
  if (before.typeOnly === after.typeOnly) return true
  const [name, side] = before.typeOnly === true ? [after, symbols.head] : [before, symbols.base]
  const declared = (name.symbols ?? []).map((id) => side.get(id))
  return (
    declared.length > 0 &&
    declared.every((symbol) => symbol !== undefined && namesTypeAlone(symbol.kind))
  )
}

/** Whether every Symbol the name gives an importer, a whole module's included, is new. */
function leadsToNewSymbols(
  name: PublicName,
  comparison: Comparison,
  visited: Set<string> = new Set(),
): boolean {
  const { symbols = [] } = name
  const whole = wholeModuleOf(name)
  if (whole === undefined) {
    return symbols.length > 0 && symbols.every((id) => !comparison.pairedHeadIds.has(id))
  }
  if (visited.has(whole)) return true
  visited.add(whole)
  const names = comparison.surfaces.head.modules.get(whole)?.names ?? []
  return names.length > 0 && names.every((each) => leadsToNewSymbols(each, comparison, visited))
}

/**
 * The files `side` did not read that a name the other side's `file` exports may still come
 * through there: a star export of the modules it was compared with, `file` itself or, where only
 * its being left over chose those modules, an entry point the other side has not.
 */
function unreadBeyond(
  file: string,
  side: AbsentSide,
  { [side]: comparedWith, leftOver }: ModulePair,
  { surfaces, sides }: Comparison,
): string[] {
  const names = comparedWith.flatMap((module) => module.names)
  return [
    ...lostStars(names, side, sides),
    ...(comparedWith.length === 0 ? lostCounterparts(file, side, sides).map((l) => l.path) : []),
    ...(leftOver === true ? unreadEntriesFor(file, side, surfaces, sides) : []),
  ]
}

/**
 * The entry points `side` alone has and did not read, any of which `file` may have become: files
 * it found, and built output it found no source for that is named as `file` is, or that is all it
 * has.
 */
function unreadEntriesFor(
  file: string,
  side: AbsentSide,
  surfaces: Comparison["surfaces"],
  sides: LossSides,
): string[] {
  const { modules, publicApi, isEntry } = surfaces[side]
  const other = surfaces[OTHER_SIDE[side]]
  const { lostFiles } = sides[side]
  const lostByOther = sides[OTHER_SIDE[side]].lostFiles
  const found = [...lostFiles.keys()].filter(
    (path) => isEntry(path) && !other.modules.has(path) && !lostByOther.has(path),
  )
  const output = publicApi.filter(
    (entry) =>
      MODULE_PATH.test(entry) &&
      !modules.has(entry) &&
      !lostFiles.has(entry) &&
      !other.publicApi.includes(entry) &&
      (modules.size === 0 || stemOf(entry) === stemOf(file)),
  )
  return [...found, ...output]
}

/** An entry of `publicApi` that is one file of a language whose modules export by name. */
const MODULE_PATH = /^[^*?[\]{}!#]+\.[cm]?[jt]sx?$/

/** `index` of `src/index.ts` and of `dist/index.d.mts`. */
function stemOf(path: string): string | undefined {
  return path.slice(path.lastIndexOf("/") + 1).split(".")[0]
}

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
