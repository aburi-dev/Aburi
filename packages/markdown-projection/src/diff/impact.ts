import type { Dependency, Symbol as IRSymbol } from "@aburi/types"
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

/** A handler is its own entry point; any other Symbol's are found by walking up its callers. */
export type Reach =
  | { readonly kind: "handler" }
  | {
      readonly kind: "walked"
      /** Handlers first, then the others, each by id. */
      readonly entryPoints: readonly EntryPoint[]
      /** The walk reached its limit, so the entry points are a part of them. */
      readonly stopped: boolean
    }

export interface EntryPoint {
  readonly name: string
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
  "framework:express:route",
  "framework:express:middleware",
  "framework:express:error-middleware",
  "framework:nestjs:route",
  "framework:trpc:procedure",
])

/** Null where the head resolved no call, which would have every entry read `none resolved`. */
export function impactIndex(graph: CallGraph, changedHere: ReadonlySet<string>): ImpactOf | null {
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
  const fileOf = sharedNameFiles(graph.symbols)

  // An entry is read for the overview and for each section that lists it, so each walk runs once.
  const known = new Map<string, Impact>()
  return (symbol) => {
    const cached = known.get(symbol.id)
    if (cached !== undefined) return cached
    const impact = impactOn(symbol)
    known.set(symbol.id, impact)
    return impact
  }

  function impactOn(symbol: IRSymbol): Impact {
    const all = [...(callersOf.get(symbol.id) ?? [])]
    const callers = all.filter((id) => !isTest(id))
    return {
      callers: callers.length,
      files: new Set(callers.map((id) => byId.get(id)?.source.file ?? id)).size,
      changedHere: callers.filter((id) => changedHere.has(id)).length,
      tests: all.length - callers.length,
      // A Symbol with no resolved caller may have callers the scan could not resolve, so only a
      // handler is its own entry point.
      reach: isHandler(symbol) ? { kind: "handler" } : walkUp(symbol.id),
    }
  }

  function walkUp(start: string): Reach {
    const seen = new Set<string>([start])
    const queue = authoredCallers(start)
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
      .map((entry) => ({ name: entry.name, file: fileOf(entry) }))
    return { kind: "walked", entryPoints, stopped }
  }
}

function isHandler(symbol: IRSymbol): boolean {
  // On a class, a boundary decorator says the framework builds it, not that it calls it.
  if (symbol.kind !== "class" && symbol.decorators.some((decorator) => decorator.boundary)) {
    return true
  }
  return HANDLER_EXT_KINDS.has(symbol.extKind ?? "")
}

/** A label for the file of each Symbol whose name another authored head Symbol carries too. */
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

export function impactLines(impact: Impact): string[] {
  const tests = impact.tests === 0 ? "" : ` · ${impact.tests} in tests`
  const callers =
    impact.callers === 0
      ? `**Callers**: none resolved${tests}`
      : `**Callers**: ${impact.callers} in ${counted(impact.files, "file", "files")}${
          impact.changedHere === 0 ? "" : ` · ${impact.changedHere} changed here`
        }${tests}`
  const entries = entryPointsText(impact.reach, SHOWN_ENTRY_POINTS, {
    more: (rest) => ` and ${rest} more`,
    stopped: ` (the walk stopped at ${WALK_LIMIT.toLocaleString("en-US")} Symbols)`,
  })
  return entries === "" ? [callers] : [callers, `**Entry points**: ${entries}`]
}

/** Empty where there is nothing to say: no entry point found by a walk that ran to its end. */
export function entryPointsText(
  reach: Reach,
  shown: number,
  wording: { readonly more: (rest: number) => string; readonly stopped: string },
): string {
  switch (reach.kind) {
    case "handler":
      return "itself"
    case "walked": {
      const { entryPoints, stopped } = reach
      const tail = stopped ? wording.stopped : ""
      if (entryPoints.length === 0) return stopped ? `none found${tail}` : ""
      const names = entryPoints.slice(0, shown).map(entryPointText).join(", ")
      const rest = entryPoints.length - shown
      return `${names}${rest > 0 ? wording.more(rest) : ""}${tail}`
    }
  }
}

function entryPointText({ name, file }: EntryPoint): string {
  return file === null ? inlineCode(name) : `${inlineCode(name)} (${inlineCode(file)})`
}
