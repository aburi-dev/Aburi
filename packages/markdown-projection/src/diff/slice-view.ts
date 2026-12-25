import {
  type Call,
  constructorsOf,
  type Symbol as IRSymbol,
  lastSegment,
  representativeSymbol,
  type SliceId,
  type SliceRecord,
  type SymbolChange,
  type SymbolId,
} from "@aburi/types"
import {
  appendAll,
  compareStrings,
  counted,
  inlineCode,
  joinWithAnd,
  ProjectionInvariantError,
  type Revision,
  shortFileLabels,
  targetText,
} from "../format"
import { deltaAxisSummary, surface } from "./change-summary"
import { moveRoute, skippedFile, unknownRevision } from "./entries"
import type { Locator } from "./locations"
import { assertNeverChange } from "./partition"
import type { SliceNamer } from "./slice-names"

/**
 * What reaches one changed Symbol from another: a resolved call, or a request it serves. The line
 * of the first, and whether only the base makes it while the caller lives on in the head.
 */
interface CallSite {
  readonly line: number
  readonly removed: boolean
  readonly request: boolean
}

type CallSites = ReadonlyMap<SymbolId, ReadonlyMap<SymbolId, CallSite>>

interface Callee {
  readonly id: SymbolId
  readonly removed: boolean
  readonly request: boolean
}

const NAMED_STARTS = 3

/** Deeper than this, a list stops reading as a tree; a call chain carries on from a new row. */
const MAX_DEPTH = 5

/** A receiver this short (`e`, `m`, `db`) says nothing about the class it holds. */
const MIN_WORD_LENGTH = 3

export function renderSliceView(
  slices: readonly SliceRecord[],
  symbols: readonly SymbolChange[],
  locate: Locator,
  nameSlice: SliceNamer,
): string[] {
  if (slices.length === 0) return []

  const changeById = indexChangesById(symbols)
  const callSites = resolvedCallSites(symbols)
  const nonSingleton = slices.filter((s) => s.members.length >= 2)
  const singleton = slices.filter((s) => s.members.length < 2)
  const shapes = nonSingleton.map((slice) => sliceShape(slice, changeById, callSites, nameSlice))
  const listed = new Set([
    ...shapes.flatMap((shape) => shape.drawn),
    ...singleton.flatMap((slice) => slice.members),
  ])
  const crossings = unresolvedCrossings(slices, changeById, listed)

  const rows: string[] = []
  rows.push(...renderUnresolvedCallNote(crossings))
  for (const [shape, title] of titled(shapes)) {
    rows.push(`### ${title} (${memberCount(shape)})`)
    appendAll(rows, renderSliceBody(shape, changeById, crossings, locate))
  }

  if (singleton.length > 0) {
    rows.push("### Standalone changes")
    rows.push("")
    rows.push("<details>")
    rows.push(
      `<summary>${singleton.length === 1 ? "1 symbol" : `${singleton.length} symbols`} with no resolved call to or from another symbol in this view</summary>`,
    )
    rows.push("")
    for (const slice of singleton) {
      const memberId = slice.members[0]
      if (memberId === undefined) {
        throw new ProjectionInvariantError("members[0]", `Slice(id=${slice.id})`)
      }
      const change = requireChangeForMember(memberId, slice.id, changeById)
      const symbol = representativeSymbol(change)
      rows.push(
        `- ${inlineCode(symbol.name)} — ${renderMemberFollowup(change, locate)} · ${locate.place(symbol, revisionOf(change))}${unresolvedCallMarker(crossings.get(memberId))}`,
      )
    }
    rows.push("")
    rows.push("</details>")
  }
  return rows
}

/**
 * The heading the Slice View writes for each Slice of two or more members, without its count: what
 * a reader of the report knows the Slice by.
 */
export function sliceTitles(
  slices: readonly SliceRecord[],
  symbols: readonly SymbolChange[],
  nameSlice: SliceNamer,
): Map<SliceId, string> {
  const changeById = indexChangesById(symbols)
  const callSites = resolvedCallSites(symbols)
  const shapes = slices
    .filter((slice) => slice.members.length >= 2)
    .map((slice) => sliceShape(slice, changeById, callSites, nameSlice))
  return new Map(titled(shapes).map(([shape, title]) => [shape.slice.id, title]))
}

interface SliceHeading {
  /** What its entry points name it, before Slices that share a name are told apart. */
  readonly name: string | null
  /** The members its trees open at, as a heading names them. */
  readonly starts: string
  readonly startSymbols: readonly IRSymbol[]
}

/** Each Slice with its title: a name other Slices share is told apart by the members it starts from. */
function titled(shapes: readonly SliceShape[]): Array<readonly [SliceShape, string]> {
  const sharing = new Map<string, SliceHeading[]>()
  for (const { heading } of shapes) {
    if (heading.name !== null)
      sharing.set(heading.name, [...(sharing.get(heading.name) ?? []), heading])
  }
  return shapes.map((shape) => {
    const { heading } = shape
    if (heading.name === null) return [shape, `From ${heading.starts}`]
    const shared = sharing.get(heading.name) ?? []
    return [
      shape,
      shared.length > 1
        ? `${heading.name} via ${startsTellingSlicesApart(heading, shared)}`
        : heading.name,
    ]
  })
}

/** A Slice's tree starts, named apart from those of the other Slices that share its name. */
function startsTellingSlicesApart(heading: SliceHeading, shared: readonly SliceHeading[]): string {
  const all = shared.flatMap((each) => each.startSymbols)
  const nameOf = namesTellingFilesApart(
    all,
    shortFileLabels(all.map((symbol) => symbol.source.file)),
  )
  return listedStarts(heading.startSymbols.map(nameOf))
}

function listedStarts(names: readonly string[]): string {
  return names.length <= NAMED_STARTS
    ? names.join(", ")
    : `${names.slice(0, NAMED_STARTS).join(", ")} and ${names.length - NAMED_STARTS} more`
}

/** The folded test members whose calls lead to a drawn one: in the head, and in the base alone. */
interface TestReach {
  readonly still: readonly IRSymbol[]
  readonly noLonger: readonly IRSymbol[]
}

/** A Slice's members, the calls that join them, the members its trees start from, and its heading. */
interface SliceShape {
  readonly slice: SliceRecord
  /** The members its trees hold: those outside test files, and whatever those call. */
  readonly drawn: readonly SymbolId[]
  readonly testsReaching: (id: SymbolId) => TestReach
  readonly inTestFiles: number
  readonly member: (id: SymbolId) => IRSymbol
  readonly callees: (id: SymbolId) => readonly Callee[]
  readonly starts: readonly SymbolId[]
  readonly labels: ReadonlyMap<string, string>
  readonly nameOf: (symbol: IRSymbol) => string
  /** Its drawn members' languages, ascending. */
  readonly languages: readonly string[]
  readonly heading: SliceHeading
}

function sliceShape(
  slice: SliceRecord,
  changeById: ReadonlyMap<SymbolId, SymbolChange>,
  callSites: CallSites,
  nameSlice: SliceNamer,
): SliceShape {
  const symbolOf = new Map<SymbolId, IRSymbol>()
  for (const memberId of slice.members) {
    symbolOf.set(
      memberId,
      representativeSymbol(requireChangeForMember(memberId, slice.id, changeById)),
    )
  }
  const member = (id: SymbolId): IRSymbol => {
    const symbol = symbolOf.get(id)
    if (symbol === undefined) {
      throw new ProjectionInvariantError(`a member ${id}`, `Slice(id=${slice.id})`)
    }
    return symbol
  }
  const calleesOf = new Map<SymbolId, Callee[]>()
  for (const memberId of slice.members) {
    const sites = [...(callSites.get(memberId) ?? new Map<SymbolId, CallSite>())]
    calleesOf.set(
      memberId,
      sites
        .filter(([callee]) => symbolOf.has(callee) && callee !== memberId)
        // A call that is gone has no line in the head to sit among the others by.
        .sort(
          ([a, x], [b, y]) =>
            Number(x.removed) - Number(y.removed) || x.line - y.line || compareStrings(a, b),
        )
        .map(([id, site]) => ({ id, removed: site.removed, request: site.request })),
    )
  }
  const callees = (id: SymbolId): readonly Callee[] => calleesOf.get(id) ?? []

  const drawn = drawnMembers(slice.members, member, callees)
  const drawnSymbols = drawn.map(member)
  const starts = treeStarts(drawn, (id) => callees(id).map((callee) => callee.id))
  const labels = shortFileLabels(drawnSymbols.map((symbol) => symbol.source.file))
  const nameOf = namesTellingFilesApart(drawnSymbols, labels)
  const startSymbols = starts.map(member)
  const named = nameSlice(drawnSymbols, startSymbols)
  return {
    slice,
    drawn,
    testsReaching: testReach(slice.members, drawn, callees, (id) => {
      const change = requireChangeForMember(id, slice.id, changeById)
      return { symbol: member(id), removed: change.status === "removed" }
    }),
    inTestFiles: [...symbolOf.values()].filter(isTestCode).length,
    member,
    callees,
    starts,
    labels,
    nameOf,
    languages: [...new Set(drawnSymbols.map((symbol) => symbol.language))].sort(compareStrings),
    heading: {
      name: named === null ? null : named.reached ? `Reached from ${named.subject}` : named.subject,
      starts: listedStarts(startSymbols.map(nameOf)),
      startSymbols,
    },
  }
}

function isTestCode(symbol: IRSymbol): boolean {
  return symbol.inTestFile === true
}

/** A test calls the code it tests, so trees opened at the tests would bury the change under them. */
function drawnMembers(
  members: readonly SymbolId[],
  member: (id: SymbolId) => IRSymbol,
  callees: (id: SymbolId) => readonly Callee[],
): SymbolId[] {
  const drawn = new Set(members.filter((id) => !isTestCode(member(id))))
  for (const id of drawn) {
    for (const callee of callees(id)) drawn.add(callee.id)
  }
  return members.filter((id) => drawn.has(id))
}

/** For a drawn member, the members its trees leave out that reach it through one another alone. */
function testReach(
  members: readonly SymbolId[],
  drawn: readonly SymbolId[],
  callees: (id: SymbolId) => readonly Callee[],
  read: (id: SymbolId) => { readonly symbol: IRSymbol; readonly removed: boolean },
): (id: SymbolId) => TestReach {
  const inTrees = new Set(drawn)
  const callersOf = new Map<SymbolId, { readonly id: SymbolId; readonly gone: boolean }[]>()
  for (const id of members) {
    if (inTrees.has(id)) continue
    const { removed } = read(id)
    for (const callee of callees(id)) {
      const callers = callersOf.get(callee.id) ?? []
      callers.push({ id, gone: removed || callee.removed })
      callersOf.set(callee.id, callers)
    }
  }
  const reaching = (from: SymbolId, inHead: boolean): Set<SymbolId> => {
    const reached = new Set<SymbolId>()
    const open = [from]
    for (let id = open.pop(); id !== undefined; id = open.pop()) {
      for (const caller of callersOf.get(id) ?? []) {
        if (reached.has(caller.id) || (inHead && caller.gone)) continue
        reached.add(caller.id)
        open.push(caller.id)
      }
    }
    return reached
  }
  return (id) => {
    const still = reaching(id, true)
    const either = reaching(id, false)
    return {
      still: [...still].map((each) => read(each).symbol),
      noLonger: [...either].filter((each) => !still.has(each)).map((each) => read(each).symbol),
    }
  }
}

function memberCount({ slice, languages, inTestFiles }: SliceShape): string {
  const across = languages.length > 1 ? ` in ${joinWithAnd(languages)}` : ""
  const tests = inTestFiles === 0 ? "" : `, ${inTestFiles} in test files`
  return `${slice.members.length} symbols${across}${tests}`
}

function testRows({ still, noLonger }: TestReach): string[] {
  const row = (tests: readonly IRSymbol[], reach: string): string[] => {
    if (tests.length === 0) return []
    const files = [...new Set(tests.map((symbol) => symbol.source.file))].sort(compareStrings)
    return [
      `- ${counted(tests.length, "test symbol", "test symbols")} in ${listedStarts(files.map(inlineCode))} ${reach} this`,
    ]
  }
  return [
    ...row(still, still.length === 1 ? "reaches" : "reach"),
    ...row(noLonger, noLonger.length === 1 ? "no longer reaches" : "no longer reach"),
  ]
}

/**
 * A Slice drawn as the calls that join it, from the members nothing else in it calls, so it reads
 * in the order the code runs rather than in the order of its ids.
 */
function renderSliceBody(
  shape: SliceShape,
  changeById: ReadonlyMap<SymbolId, SymbolChange>,
  crossings: ReadonlyMap<SymbolId, readonly Call[]>,
  locate: Locator,
): string[] {
  const { slice, drawn, member, callees, starts, labels, nameOf } = shape
  const shown = new Set<SymbolId>()
  const tree: string[] = []
  const resumed: SymbolId[] = []
  const draw = (id: SymbolId, depth: number, reached: Callee | null) => {
    const indent = "  ".repeat(depth)
    const symbol = member(id)
    const name = nameOf(symbol)
    const how = reachedBy(reached)
    if (shown.has(id)) {
      tree.push(`${indent}- ${name} *(${how === null ? "" : `${how}; `}see above)*`)
      return
    }
    shown.add(id)
    const change = requireChangeForMember(id, slice.id, changeById)
    const at = locate.place(symbol, revisionOf(change), labels.get(symbol.source.file))
    tree.push(
      `${indent}- ${name}${how === null ? "" : ` *(${how})*`} — ${renderMemberFollowup(change, locate)} · ${at}${unresolvedCallMarker(crossings.get(id))}`,
    )
    for (const row of testRows(shape.testsReaching(id))) tree.push(`${indent}  ${row}`)
    const next = callees(id)
    if (depth === MAX_DEPTH && next.some((callee) => !shown.has(callee.id))) {
      resumed.push(id)
      return
    }
    for (const callee of next) draw(callee.id, depth + 1, callee)
  }
  for (const start of starts) {
    draw(start, 0, null)
    // A resumed chain that is itself too deep is resumed again, further down this list.
    for (const from of resumed) {
      tree.push(`- ${nameOf(member(from))} *(continued)*`)
      for (const callee of callees(from)) draw(callee.id, 1, callee)
    }
    resumed.length = 0
  }
  if (shown.size !== drawn.length) {
    throw new ProjectionInvariantError(
      "every drawn member reached from a start",
      `Slice(id=${slice.id})`,
    )
  }

  const files = [...new Set(drawn.map((id) => member(id).source.file))].sort(compareStrings)
  return [
    "",
    `${files.length === 1 ? "File" : "Files"}: ${files.map(inlineCode).join(", ")}`,
    "",
    ...tree,
    "",
  ]
}

/** How a row's member is reached, where the indentation alone would read as a call it is not. */
function reachedBy(callee: Callee | null): string | null {
  if (callee === null) return null
  if (callee.request) return callee.removed ? "request removed" : "request"
  return callee.removed ? "call removed" : null
}

/**
 * Where the trees open: each member no other member calls or requests, and the first member of
 * each ring of them that no member outside it reaches. Every member is reachable from one of them.
 */
function treeStarts(
  members: readonly SymbolId[],
  callees: (id: SymbolId) => readonly SymbolId[],
): SymbolId[] {
  const component = strongComponents(members, callees)
  const entered = new Set<number>()
  for (const id of members) {
    for (const callee of callees(id)) {
      const target = component.get(callee)
      if (target !== undefined && target !== component.get(id)) entered.add(target)
    }
  }
  const opened = new Set<number>()
  return members.filter((id) => {
    const own = component.get(id)
    if (own === undefined || entered.has(own) || opened.has(own)) return false
    opened.add(own)
    return true
  })
}

interface Visit {
  readonly id: SymbolId
  readonly order: number
  low: number
  next: number
}

/**
 * Tarjan's strongly connected components, numbered, without recursion: a chain of calls can be as
 * long as the Slice.
 */
function strongComponents(
  members: readonly SymbolId[],
  callees: (id: SymbolId) => readonly SymbolId[],
): Map<SymbolId, number> {
  const visits = new Map<SymbolId, Visit>()
  const component = new Map<SymbolId, number>()
  let components = 0
  const open: SymbolId[] = []
  const frames: Visit[] = []
  const enter = (id: SymbolId) => {
    const visit = { id, order: visits.size, low: visits.size, next: 0 }
    visits.set(id, visit)
    open.push(id)
    frames.push(visit)
  }
  for (const root of members) {
    if (visits.has(root)) continue
    enter(root)
    for (let visit = frames.at(-1); visit !== undefined; visit = frames.at(-1)) {
      const to = callees(visit.id)[visit.next++]
      if (to !== undefined) {
        const seen = visits.get(to)
        if (seen === undefined) enter(to)
        else if (!component.has(to)) visit.low = Math.min(visit.low, seen.order)
        continue
      }
      frames.pop()
      const parent = frames.at(-1)
      if (parent !== undefined) parent.low = Math.min(parent.low, visit.low)
      if (visit.low !== visit.order) continue
      for (let id = open.pop(); id !== undefined; id = open.pop()) {
        component.set(id, components)
        if (id === visit.id) break
      }
      components++
    }
  }
  return component
}

/**
 * The calls and requests each changed Symbol makes to another, read from both revisions as the
 * Slices were: a base one is named by the head ids of the pairs at its ends, and one that builds a
 * class is a call to its constructor as well. A head one's line wins
 * over a base one's, since the head is the code under review, and within a revision a call over a
 * request, since the call is what the reader follows in the code.
 */
function resolvedCallSites(symbols: readonly SymbolChange[]): CallSites {
  const headIdOf = new Map<SymbolId, SymbolId>()
  for (const change of symbols) {
    if ("before" in change) headIdOf.set(change.before.id, change.after.id)
  }
  const constructorOf = constructorsOf(symbols.map(representativeSymbol))
  const runBy = (callee: SymbolId): SymbolId[] => {
    const run = constructorOf.get(callee)
    return run === undefined ? [callee] : [callee, run]
  }
  const sites = new Map<SymbolId, Map<SymbolId, CallSite>>()
  for (const change of symbols) {
    const caller = representativeSymbol(change).id
    const callees = sites.get(caller) ?? new Map<SymbolId, CallSite>()
    sites.set(caller, callees)
    const revisions = revisionsOf(change)
    const inHead = revisions.some(([, isBase]) => !isBase)
    for (const [symbol, isBase] of revisions) {
      const named = (id: SymbolId) => (isBase ? (headIdOf.get(id) ?? id) : id)
      const calls = firstLines(
        symbol.calls.flatMap((call) =>
          call.resolved === null || call.resolved === undefined
            ? []
            : runBy(named(call.resolved)).map((id) => [id, call.line] as const),
        ),
      )
      const requests = firstLines(
        symbol.effects.flatMap(({ request, propagated, line }) =>
          propagated === true || line === undefined
            ? []
            : (request?.servedBy ?? []).map((server) => [named(server), line] as const),
        ),
      )
      const removed = isBase && inHead
      for (const [callee, line] of calls) {
        if (!callees.has(callee)) callees.set(callee, { line, removed, request: false })
      }
      for (const [callee, line] of requests) {
        if (!callees.has(callee) && !calls.has(callee)) {
          callees.set(callee, { line, removed, request: true })
        }
      }
    }
  }
  return sites
}

function firstLines(sites: Iterable<readonly [SymbolId, number]>): Map<SymbolId, number> {
  const lines = new Map<SymbolId, number>()
  for (const [id, line] of sites) {
    const first = lines.get(id)
    if (first === undefined || line < first) lines.set(id, line)
  }
  return lines
}

/**
 * Head first, so that a call both revisions make keeps the head's line. An unknown Symbol is read
 * as the one revision it has, whose calls are not gone, only unseen in the other.
 */
function revisionsOf(change: SymbolChange): Array<readonly [IRSymbol, boolean]> {
  switch (change.status) {
    case "added":
      return [[change.symbol, false]]
    case "removed":
      return [[change.symbol, true]]
    case "unknown":
      return [[change.symbol, change.absentFrom === "head"]]
    case "changed":
    case "moved+changed":
    case "dropped-toggled":
    case "moved":
      return [
        [change.after, false],
        [change.before, true],
      ]
    default:
      return assertNeverChange(change)
  }
}

interface NamedMember {
  readonly owner: string | null
  readonly slice: SliceId
}

/**
 * Each listed member's unresolved calls, in either revision, that could be a call to a member of
 * another Slice. Only such a call could have drawn the edge that joins two Slices; one to `push` or `join`
 * cannot.
 */
function unresolvedCrossings(
  slices: readonly SliceRecord[],
  changeById: ReadonlyMap<SymbolId, SymbolChange>,
  listed: ReadonlySet<SymbolId>,
): Map<SymbolId, Call[]> {
  const membersByName = new Map<string, NamedMember[]>()
  for (const slice of slices) {
    for (const memberId of slice.members) {
      const change = changeById.get(memberId)
      if (change === undefined) continue
      const { name, owner } = nameParts(representativeSymbol(change).name)
      const named = membersByName.get(name) ?? []
      named.push({ owner, slice: slice.id })
      membersByName.set(name, named)
    }
  }
  const crossings = new Map<SymbolId, Call[]>()
  for (const slice of slices) {
    for (const memberId of slice.members) {
      const change = changeById.get(memberId)
      if (change === undefined || !listed.has(memberId)) continue
      const calls = new Map<string, Call>()
      for (const [revision] of revisionsOf(change)) {
        const callerOwner = nameParts(revision.name).owner
        for (const call of revision.calls) {
          if (call.resolved !== null || call.local === true || calls.has(call.target)) continue
          const target = nameParts(call.target)
          const reaches = (membersByName.get(target.name) ?? []).some(
            (other) => other.slice !== slice.id && couldReach(target, callerOwner, other.owner),
          )
          if (reaches) calls.set(call.target, call)
        }
      }
      if (calls.size > 0) crossings.set(memberId, [...calls.values()])
    }
  }
  return crossings
}

interface NameParts {
  readonly name: string
  /** Everything before the name: the receiver chain of a call, the owner chain of a Symbol. */
  readonly head: string | null
  /** The last segment of `head`. */
  readonly owner: string | null
}

function nameParts(qualified: string): NameParts {
  const name = lastSegment(qualified)
  const head = qualified.slice(0, qualified.length - name.length).replace(/(\.|::)$/, "")
  return head.length === 0
    ? { name, head: null, owner: null }
    : { name, head, owner: lastSegment(head) }
}

/**
 * Whether an unresolved call could be one to a member whose name it ends in. A bare call can reach a
 * plain function and a call through a receiver a method, or names alone would tie every
 * `id.slice(…)` to a helper called `slice`. The resolver already links a call to a method its
 * caller's class declares, so `this.save()` and `super.save()` are left for an inherited one, of a
 * class nothing here names, and `this.repo.save()` for whatever was injected into the field, which
 * its name need not say (`this.db` holding a `Database`). Any other receiver has to share a word
 * with the method's class, as `getRepo` does with `UserRepo` and `part` does not with `rulePayload`.
 */
function couldReach(target: NameParts, callerOwner: string | null, owner: string | null): boolean {
  if (target.head === null || owner === null) return target.head === null && owner === null
  if (target.head === "this" || target.head === "super") return callerOwner !== null
  if (target.head.startsWith("this.") || target.head.startsWith("super.")) return true
  return target.owner !== null && sharesWord(target.owner, owner)
}

function sharesWord(receiver: string, owner: string): boolean {
  const ownerWords = wordsOf(owner)
  return wordsOf(receiver).some((word) =>
    ownerWords.some((other) => word.startsWith(other) || other.startsWith(word)),
  )
}

/** `getHTTPRepo` → `get`, `http`, `repo`; `<computed>` and words shorter than a receiver needs are left out. */
function wordsOf(identifier: string): string[] {
  if (identifier.includes("<")) return []
  return identifier
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= MIN_WORD_LENGTH)
}

function renderUnresolvedCallNote(crossings: ReadonlyMap<SymbolId, readonly Call[]>): string[] {
  let count = 0
  for (const calls of crossings.values()) count += calls.length
  if (count === 0) return []
  const calls =
    count === 1
      ? "1 call below names a changed symbol in another Slice but was"
      : `${count} calls below name a changed symbol in another Slice but were`
  return [`> ⚠ ${calls} not resolved to it, so those Slices may belong together.`, ""]
}

function unresolvedCallMarker(calls: readonly Call[] | undefined): string {
  if (calls === undefined || calls.length === 0) return ""
  const targets = [...new Set(calls.map((call) => targetText(call.target)))].map(inlineCode)
  return ` · ⚠ unresolved ${targets.length === 1 ? "call" : "calls"} to ${targets.join(", ")}`
}

function requireChangeForMember(
  memberId: SymbolId,
  sliceId: SliceId,
  changeById: ReadonlyMap<SymbolId, SymbolChange>,
): SymbolChange {
  const change = changeById.get(memberId)
  if (change === undefined) {
    throw new ProjectionInvariantError(
      `a diff.symbols[] entry for member ${memberId}`,
      `Slice(id=${sliceId})`,
    )
  }
  return change
}

function renderMemberFollowup(change: SymbolChange, locate: Locator): string {
  switch (change.status) {
    case "added":
      return `new ${surface(change.symbol)}`
    case "removed":
      return `removed ${surface(change.symbol)}`
    case "moved":
      return `moved ${moveRoute(change.before, change.after, locate)}`
    case "moved+changed":
      return `moved ${moveRoute(change.before, change.after, locate)}; ${deltaAxisSummary(change.delta)}`
    case "changed":
      return deltaAxisSummary(change.delta)
    case "dropped-toggled":
      return change.direction === "to-dropped" ? "now dropped" : "no longer dropped"
    case "unknown": {
      const file = change.lostPath === undefined ? "this file" : skippedFile(change)
      return `unknown: the ${change.absentFrom} scan skipped ${file} (${change.reason})`
    }
  }
}

/** The revision a change's representative Symbol is read in. */
function revisionOf(change: SymbolChange): Revision {
  if (change.status === "removed") return "base"
  return change.status === "unknown" ? unknownRevision(change) : "head"
}

// Every file has a `<module>` and may have a `<default>`, and two members of one name in two files
// read as one; their file's label tells them apart.
function namesTellingFilesApart(
  members: readonly IRSymbol[],
  labels: ReadonlyMap<string, string>,
): (symbol: IRSymbol) => string {
  const files = new Map<string, Set<string>>()
  for (const { name, source } of members) {
    const seen = files.get(name) ?? new Set<string>()
    seen.add(source.file)
    files.set(name, seen)
  }
  return ({ name, source }) => {
    const shared = (files.get(name)?.size ?? 0) > 1
    if (!shared && !FILE_SCOPED_NAMES.has(name)) return inlineCode(name)
    return inlineCode(`${labels.get(source.file) ?? source.file} ${name}`)
  }
}

const FILE_SCOPED_NAMES: ReadonlySet<string> = new Set(["<module>", "<default>"])

function indexChangesById(symbols: readonly SymbolChange[]): Map<SymbolId, SymbolChange> {
  const map = new Map<SymbolId, SymbolChange>()
  for (const change of symbols) map.set(representativeSymbol(change).id, change)
  return map
}
