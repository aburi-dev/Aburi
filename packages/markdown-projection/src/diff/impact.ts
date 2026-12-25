import {
  constructedClass,
  type Dependency,
  type Symbol as IRSymbol,
  lastSegment,
  type SymbolChange,
} from "@aburi/types"
import { compareStrings, counted, inlineCode, isSymbolIdEndpoint, shortFileLabels } from "../format"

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
  /** The fewest path segments that tell its file apart, where other head Symbols share its name. */
  readonly file: string | null
}

export type ImpactOf = (symbol: IRSymbol) => Impact

/** A hub called from everywhere would otherwise walk the whole graph for every entry. */
const WALK_LIMIT = 10_000

/**
 * The extKinds a framework calls a request or an event into. The others name what the code calls or
 * builds on the way there, a hook or a provider, where a walk stopping would name the wrong place.
 */
const HANDLER_EXT_KINDS: ReadonlySet<string> = new Set([
  "framework:next:page",
  "framework:next:layout",
  "framework:next:template",
  "framework:next:loading",
  "framework:next:error",
  "framework:next:not-found",
  "framework:next:route",
  "framework:next:server-action",
  "framework:next:middleware",
  "framework:next:api-route",
  "framework:next:data",
  "framework:next:app",
  "framework:next:document",
  "framework:express:route",
  "framework:express:middleware",
  "framework:express:error-middleware",
  "framework:express:mount",
  "framework:express:registrar",
  "framework:fastify:route",
  "framework:fastify:hook",
  "framework:fastify:plugin",
  "framework:fastify:error-handler",
  "framework:fastify:not-found-handler",
  "framework:hono:app",
  "framework:hono:route",
  "framework:hono:middleware",
  "framework:hono:error-handler",
  "framework:hono:not-found-handler",
  "framework:nestjs:route",
  "framework:trpc:procedure",
  "framework:react-router:loader",
  "framework:react-router:action",
  "framework:react-router:client-loader",
  "framework:react-router:client-action",
  "framework:react-router:middleware",
  "framework:react-router:client-middleware",
  "framework:react-router:component",
  "framework:react-router:layout",
  "framework:react-router:error-boundary",
  "framework:react-router:hydrate-fallback",
  "framework:react-router:meta",
  "framework:react-router:links",
  "framework:react-router:headers",
  "framework:react-router:should-revalidate",
  "framework:nitro:route",
  "framework:nitro:middleware",
  "framework:sveltekit:endpoint",
  "framework:sveltekit:page-load",
  "framework:sveltekit:layout-load",
  "framework:sveltekit:page-server-load",
  "framework:sveltekit:layout-server-load",
  "framework:sveltekit:actions",
  "framework:sveltekit:action",
  "framework:sveltekit:entries",
  "framework:sveltekit:handle",
  "framework:sveltekit:handle-fetch",
  "framework:sveltekit:handle-error",
  "framework:sveltekit:init",
  "framework:sveltekit:reroute",
  "framework:sveltekit:transport",
])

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
    const authored = namers.filter((each) => each.inTestFile !== true)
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
  const isTest = (id: string) => byId.get(id)?.inTestFile === true
  const authoredCallers = (id: string) => [...(callersOf.get(id) ?? [])].filter((c) => !isTest(c))
  const isEntry = (symbol: IRSymbol): boolean =>
    isHandler(symbol) || (authoredCallers(symbol.id).length === 0 && symbol.visibility === "public")
  const labelOf = sharedNameFiles(graph.symbols)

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
        .map((entry) => ({ symbol: entry, file: labelOf(entry) }))
      return { kind: "walked", entryPoints, stopped }
    },
  }
}

export function isHandler(symbol: IRSymbol): boolean {
  // On a class, a boundary decorator says the framework builds it, not that it calls it.
  if (symbol.kind !== "class" && symbol.decorators.some((decorator) => decorator.boundary)) {
    return true
  }
  return HANDLER_EXT_KINDS.has(symbol.extKind ?? "")
}

function sharedNameFiles(symbols: readonly IRSymbol[]): (symbol: IRSymbol) => string | null {
  const filesByName = new Map<string, string[]>()
  for (const symbol of symbols) {
    if (symbol.inTestFile === true) continue
    const files = filesByName.get(symbol.name) ?? []
    files.push(symbol.source.file)
    filesByName.set(symbol.name, files)
  }
  const labels = new Map<string, Map<string, string>>()
  return (symbol) => {
    const files = filesByName.get(symbol.name) ?? []
    if (files.length < 2) return null
    let byFile = labels.get(symbol.name)
    if (byFile === undefined) {
      byFile = shortFileLabels(files)
      labels.set(symbol.name, byFile)
    }
    return byFile.get(symbol.source.file) ?? symbol.source.file
  }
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

function entryPointText({ symbol, file }: EntryPoint, name: NameStyle): string {
  return file === null ? name(symbol.name) : `${name(symbol.name)} (${name(file)})`
}
