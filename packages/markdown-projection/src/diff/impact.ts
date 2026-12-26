import {
  constructedClass,
  type Dependency,
  type Symbol as IRSymbol,
  isTestCode,
  lastSegment,
  type SymbolChange,
} from "@aburi/types"
import { compareStrings, counted, inlineCode, isSymbolIdEndpoint, shortFileLabels } from "../format"
import { classIndex, type EntryLabel, isHandler, labelOf } from "./entry-labels"

/** The head revision's Symbols and edges, which say who calls what the diff changed. */
export interface CallGraph {
  readonly symbols: readonly IRSymbol[]
  readonly dependencies: readonly Dependency[]
}

export interface Impact {
  /** The resolved callers outside test code; a call the scan could not resolve is not among them. */
  readonly callers: number
  readonly files: number
  readonly changedHere: number
  readonly tests: number
  readonly reach: Reach
}

export type Reach =
  | { readonly kind: "handler" }
  | {
      readonly kind: "walked"
      readonly entryPoints: readonly EntryPoint[]
      /** The walk reached its limit, so the entry points are a part of them. */
      readonly stopped: boolean
    }

export interface EntryPoint {
  readonly symbol: IRSymbol
  /** Null for one with no label, which is written by its Symbol's name. */
  readonly label: EntryLabel | null
  /** What tells it from the other head Symbols written alike: its file, and its line where needed. */
  readonly place: string | null
}

export type ImpactOf = (symbol: IRSymbol) => Impact

/** A hub called from everywhere would otherwise walk the whole graph for every entry. */
const WALK_LIMIT = 10_000

/** The ids of the head's Symbols the diff changed, which a caller is counted as `changed here` by. */
export function headIdsOf(changes: readonly SymbolChange[]): Set<string> {
  const ids = new Set<string>()
  for (const change of changes) {
    if (change.status === "removed") continue
    // An unknown change the head could not read carries the base's Symbol.
    if (change.status === "unknown" && change.absentFrom === "head") continue
    ids.add(("symbol" in change ? change.symbol : change.after).id)
  }
  return ids
}

/** Null where the head resolved no call, which would have every entry read `none resolved`. */
export function impactIndex(graph: CallGraph, changedHere: ReadonlySet<string>): ImpactOf | null {
  const walker = callWalker(graph)
  if (walker === null) return null
  return memoized((symbol) => {
    const built = constructedClass(symbol)
    const all =
      built === null
        ? walker.callersOf(symbol.id)
        : [...new Set([...walker.callersOf(symbol.id), ...walker.callersOf(built)])].filter(
            (id) => id !== symbol.id,
          )
    const callers = all.filter((id) => !walker.isTest(id))
    return {
      callers: callers.length,
      files: new Set(callers.map((id) => walker.fileOf(id))).size,
      changedHere: callers.filter((id) => changedHere.has(id)).length,
      tests: all.length - callers.length,
      // A Symbol with no resolved caller may have callers the scan could not resolve, so only a
      // handler is its own entry point.
      reach: isHandler(symbol) ? { kind: "handler" } : walker.walkUp(symbol.id, callers),
    }
  })
}

/** What reaches a data model: the head's signatures that name it, and the entry points above them. */
export interface TypeImpact {
  /** The kept Symbols outside test code whose signature names the type. */
  readonly namedBy: number
  readonly files: number
  readonly tests: number
  /** The head's other interfaces, type aliases and classes under the same last segment. */
  readonly sharingTheName: number
  /** Null where the head resolved no call. */
  readonly reach: Reach | null
}

export type TypeImpactOf = (symbol: IRSymbol) => TypeImpact

const TYPE_KINDS: ReadonlySet<IRSymbol["kind"]> = new Set(["interface", "type", "class"])

/**
 * The head records no edge from a Symbol to the types it names, so a type is named where an
 * identifier of a kept Symbol's signature spells the last segment of its name.
 */
export function typeImpactIndex(graph: CallGraph): TypeImpactOf {
  let index: {
    readonly walker: CallWalker | null
    readonly namers: ReadonlyMap<string, readonly IRSymbol[]>
    readonly types: ReadonlyMap<string, readonly IRSymbol[]>
  } | null = null
  return memoized((symbol) => {
    index ??= {
      walker: callWalker(graph),
      namers: groupBy(
        graph.symbols.filter((each) => !each.dropped),
        signatureIdentifiers,
      ),
      types: groupBy(
        graph.symbols.filter((each) => TYPE_KINDS.has(each.kind)),
        (each) => [lastSegment(each.name)],
      ),
    }
    const name = lastSegment(symbol.name)
    const namers = index.namers.get(name) ?? []
    const authored = namers.filter((each) => !isTestCode(each))
    return {
      namedBy: authored.length,
      files: new Set(authored.map((each) => each.source.file)).size,
      tests: namers.length - authored.length,
      sharingTheName: (index.types.get(name) ?? []).filter((each) => each.id !== symbol.id).length,
      reach:
        index.walker?.walkUp(
          symbol.id,
          authored.map((each) => each.id),
        ) ?? null,
    }
  })
}

const IDENTIFIER = /[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/gu

function signatureIdentifiers(symbol: IRSymbol): string[] {
  const { signature } = symbol
  if (signature === undefined || signature === null) return []
  const texts = [signature, ...(signature.overloads ?? [])].flatMap((written) => [
    ...written.inputs.map((input) => input.type),
    ...written.outputs,
    ...written.throws,
    ...written.typeParameters,
  ])
  return [...new Set(texts.flatMap((text) => text.match(IDENTIFIER) ?? []))]
}

function groupBy(
  symbols: readonly IRSymbol[],
  keysOf: (symbol: IRSymbol) => readonly string[],
): Map<string, IRSymbol[]> {
  const groups = new Map<string, IRSymbol[]>()
  for (const symbol of symbols) {
    for (const key of keysOf(symbol)) {
      const group = groups.get(key) ?? []
      group.push(symbol)
      groups.set(key, group)
    }
  }
  return groups
}

/** An entry is read for the overview and for each section that lists it, so each walk runs once. */
function memoized<T>(read: (symbol: IRSymbol) => T): (symbol: IRSymbol) => T {
  const known = new Map<string, T>()
  return (symbol) => {
    const cached = known.get(symbol.id)
    if (cached !== undefined) return cached
    const value = read(symbol)
    known.set(symbol.id, value)
    return value
  }
}

interface CallWalker {
  /** Every resolved caller of the Symbol, test code included, itself left out. */
  readonly callersOf: (id: string) => readonly string[]
  readonly isTest: (id: string) => boolean
  readonly fileOf: (id: string) => string
  /** The entry points above `from`, the Symbols outside test code a walk from `start` begins at. */
  readonly walkUp: (start: string, from: readonly string[]) => Reach
}

/** Null where the head resolved no call. */
function callWalker(graph: CallGraph): CallWalker | null {
  const byId = new Map(graph.symbols.map((symbol) => [symbol.id as string, symbol]))
  const callersOf = new Map<string, Set<string>>()
  let anyCall = false
  for (const edge of graph.dependencies) {
    if (edge.via !== "call" || !isSymbolIdEndpoint(edge.from) || !isSymbolIdEndpoint(edge.to)) {
      continue
    }
    anyCall = true
    if (edge.from === edge.to) continue
    const callers = callersOf.get(edge.to) ?? new Set<string>()
    callers.add(edge.from)
    callersOf.set(edge.to, callers)
  }
  if (!anyCall) return null
  const isTest = (id: string) => {
    const symbol = byId.get(id)
    return symbol !== undefined && isTestCode(symbol)
  }
  const authoredCallers = (id: string) => [...(callersOf.get(id) ?? [])].filter((c) => !isTest(c))
  const isEntry = (symbol: IRSymbol): boolean =>
    isHandler(symbol) || (authoredCallers(symbol.id).length === 0 && symbol.visibility === "public")
  const entryPointOf = entryPointsOf(graph.symbols)

  return {
    callersOf: (id) => [...(callersOf.get(id) ?? [])],
    isTest,
    fileOf: (id) => byId.get(id)?.source.file ?? id,
    walkUp: (start, from) => {
      const seen = new Set<string>([start])
      const queue = [...from]
      const entries: IRSymbol[] = []
      let stopped = false
      for (const id of queue) {
        if (seen.has(id)) continue
        if (seen.size >= WALK_LIMIT) {
          stopped = true
          break
        }
        seen.add(id)
        const symbol = byId.get(id)
        if (symbol === undefined) continue
        if (isEntry(symbol)) {
          entries.push(symbol)
          if (isHandler(symbol)) continue
        }
        queue.push(...authoredCallers(id))
      }
      const entryPoints = entries
        .sort((a, b) => Number(isHandler(b)) - Number(isHandler(a)) || compareStrings(a.id, b.id))
        .map(entryPointOf)
      return { kind: "walked", entryPoints, stopped }
    },
  }
}

function entryPointsOf(symbols: readonly IRSymbol[]): (symbol: IRSymbol) => EntryPoint {
  const ownerOf = classIndex(symbols)
  const writtenAlike = groupBy(
    symbols.filter((symbol) => !isTestCode(symbol)),
    (symbol) => [writtenAs(symbol, labelOf(symbol, ownerOf))],
  )
  const filesOf = new Map<string, Map<string, string>>()
  const placeOf = (symbol: IRSymbol, written: string): string | null => {
    const alike = writtenAlike.get(written) ?? []
    if (alike.length < 2) return null
    const { file, startLine } = symbol.source
    let files = filesOf.get(written)
    if (files === undefined) {
      files = shortFileLabels(alike.map((each) => each.source.file))
      filesOf.set(written, files)
    }
    const shown = files.get(file) ?? file
    const inFile = alike.filter((each) => each.source.file === file)
    return inFile.length < 2 ? shown : `${shown}:${startLine}`
  }
  return (symbol) => {
    const label = labelOf(symbol, ownerOf)
    return { symbol, label, place: placeOf(symbol, writtenAs(symbol, label)) }
  }
}

function writtenAs(symbol: IRSymbol, label: EntryLabel | null): string {
  return label === null ? symbol.name : label.text
}

const SHOWN_ENTRY_POINTS = 3

const ENTRY_POINT_WORDING = {
  more: (rest: number) => ` and ${rest} more`,
  stopped: ` (the walk stopped at ${WALK_LIMIT.toLocaleString("en-US")} Symbols)`,
}

/** A line an entry writes about what reaches its Symbol: the label, and what follows it. */
export interface ImpactRow {
  readonly label: string
  readonly text: string
}

/** How a row writes a Symbol's name or a file: in a code span, or as the text it is. */
export type NameStyle = (text: string) => string

export function impactRows(impact: Impact, name: NameStyle = inlineCode): ImpactRow[] {
  const tests = impact.tests === 0 ? "" : ` · ${impact.tests} in tests`
  const callers =
    impact.callers === 0
      ? `none resolved${tests}`
      : `${impact.callers} in ${counted(impact.files, "file", "files")}${
          impact.changedHere === 0 ? "" : ` · ${impact.changedHere} changed here`
        }${tests}`
  const entries = entryPointsText(impact.reach, SHOWN_ENTRY_POINTS, ENTRY_POINT_WORDING, name)
  return [
    { label: "Callers", text: callers },
    ...(entries === "" ? [] : [{ label: "Entry points", text: entries }]),
  ]
}

export function typeImpactRows(impact: TypeImpact, name: NameStyle = inlineCode): ImpactRow[] {
  const tests = impact.tests === 0 ? "" : ` · ${impact.tests} in tests`
  const shared =
    impact.sharingTheName === 0
      ? ""
      : ` · ${impact.sharingTheName === 1 ? "1 other type shares" : `${impact.sharingTheName} other types share`} the name`
  const named =
    impact.namedBy === 0
      ? "none found in signatures"
      : `${counted(impact.namedBy, "signature", "signatures")} in ${counted(impact.files, "file", "files")}`
  const entries =
    impact.reach === null
      ? ""
      : entryPointsText(impact.reach, SHOWN_ENTRY_POINTS, ENTRY_POINT_WORDING, name)
  return [
    { label: "Named by", text: `${named}${tests}${shared}` },
    ...(entries === "" ? [] : [{ label: "Entry points", text: entries }]),
  ]
}

export function impactLines(impact: Impact): string[] {
  return impactRows(impact).map(boldLabelled)
}

export function typeImpactLines(impact: TypeImpact): string[] {
  return typeImpactRows(impact).map(boldLabelled)
}

export function boldLabelled({ label, text }: ImpactRow): string {
  return `**${label}**: ${text}`
}

export function entryPointsText(
  reach: Reach,
  shown: number,
  wording: { readonly more: (rest: number) => string; readonly stopped: string },
  name: NameStyle = inlineCode,
): string {
  switch (reach.kind) {
    case "handler":
      return "itself"
    case "walked": {
      const { entryPoints, stopped } = reach
      const tail = stopped ? wording.stopped : ""
      if (entryPoints.length === 0) return stopped ? `none found${tail}` : ""
      const names = entryPoints
        .slice(0, shown)
        .map((entry) => entryPointText(entry, name))
        .join(", ")
      const rest = entryPoints.length - shown
      return `${names}${rest > 0 ? wording.more(rest) : ""}${tail}`
    }
  }
}

function entryPointText({ symbol, label, place }: EntryPoint, name: NameStyle): string {
  const written = name(writtenAs(symbol, label))
  return place === null ? written : `${written} (${name(place)})`
}
