import type { Dependency, Symbol as IRSymbol } from "@aburi/types"
import { compareStrings, counted, inlineCode, isSymbolIdEndpoint } from "../format"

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
  /** The entry points the callers lead up to, boundaries first; empty when it is a boundary. */
  readonly entryPoints: readonly string[]
  readonly itself: boolean
}

export type ImpactOf = (symbol: IRSymbol) => Impact | null

export const NO_IMPACT: ImpactOf = () => null

/** A hub called from everywhere would otherwise walk the whole graph for every entry. */
const WALK_LIMIT = 10_000

export function impactIndex(graph: CallGraph, changedHere: ReadonlySet<string>): ImpactOf {
  const byId = new Map(graph.symbols.map((symbol) => [symbol.id as string, symbol]))
  const callersOf = new Map<string, Set<string>>()
  for (const edge of graph.dependencies) {
    if (edge.via !== "call" || !isSymbolIdEndpoint(edge.from) || !isSymbolIdEndpoint(edge.to)) {
      continue
    }
    if (edge.from === edge.to) continue
    const callers = callersOf.get(edge.to) ?? new Set<string>()
    callers.add(edge.from)
    callersOf.set(edge.to, callers)
  }
  const isTest = (id: string) => byId.get(id)?.inTestFile === true
  const authoredCallers = (id: string) => [...(callersOf.get(id) ?? [])].filter((c) => !isTest(c))
  const isEntry = (id: string): boolean => {
    const symbol = byId.get(id)
    if (symbol === undefined) return false
    return (
      isBoundary(symbol) || (authoredCallers(id).length === 0 && symbol.visibility === "public")
    )
  }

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
    // Only a boundary is an entry point by what it is; a Symbol with no resolved caller may have
    // callers the scan could not resolve.
    const symbolIsBoundary = isBoundary(symbol)
    return {
      callers: callers.length,
      files: new Set(callers.map((id) => byId.get(id)?.source.file ?? id)).size,
      changedHere: callers.filter((id) => changedHere.has(id)).length,
      tests: all.length - callers.length,
      entryPoints: symbolIsBoundary ? [] : entryPointsAbove(symbol.id),
      itself: symbolIsBoundary,
    }
  }

  function entryPointsAbove(start: string): string[] {
    const seen = new Set<string>([start])
    const queue = authoredCallers(start)
    const entries: IRSymbol[] = []
    for (const id of queue) {
      if (seen.size >= WALK_LIMIT) break
      if (seen.has(id)) continue
      seen.add(id)
      const symbol = byId.get(id)
      if (symbol === undefined) continue
      if (isEntry(id)) {
        entries.push(symbol)
        // A boundary is where a request comes in, so nothing above it is reached through it.
        if (isBoundary(symbol)) continue
      }
      queue.push(...authoredCallers(id))
    }
    return entries
      .sort((a, b) => Number(isBoundary(b)) - Number(isBoundary(a)) || compareStrings(a.id, b.id))
      .map((entry) => entry.name)
  }
}

function isBoundary(symbol: IRSymbol): boolean {
  return (
    symbol.decorators.some((decorator) => decorator.boundary) ||
    (symbol.extKind ?? "").startsWith("framework:")
  )
}

const SHOWN_ENTRY_POINTS = 3

export function impactLines(impact: Impact | null): string[] {
  if (impact === null) return []
  const tests = impact.tests === 0 ? "" : ` · ${impact.tests} in tests`
  const callers =
    impact.callers === 0
      ? `**Callers**: none resolved${tests}`
      : `**Callers**: ${impact.callers} in ${counted(impact.files, "file", "files")}${
          impact.changedHere === 0 ? "" : ` · ${impact.changedHere} changed here`
        }${tests}`
  const entries = entryPointsText(impact, SHOWN_ENTRY_POINTS, (rest) => ` and ${rest} more`)
  return entries === "" ? [callers] : [callers, `**Entry points**: ${entries}`]
}

export function entryPointsText(
  impact: Impact,
  shown: number,
  more: (rest: number) => string,
): string {
  if (impact.itself) return "itself"
  const { entryPoints } = impact
  if (entryPoints.length === 0) return ""
  const names = entryPoints.slice(0, shown).map(inlineCode).join(", ")
  const rest = entryPoints.length - shown
  return rest > 0 ? `${names}${more(rest)}` : names
}
