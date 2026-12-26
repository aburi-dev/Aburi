import {
  projectSliceTitles,
  projectSymbolChanges,
  type SymbolChangeProjection,
} from "@aburi/markdown-projection"
import {
  type ChangedSourceOf,
  type DiffResult,
  headSymbolOf,
  type IR,
  type Symbol as IRSymbol,
  type SliceId,
  type SliceRecord,
  type SymbolChange,
  type SymbolId,
} from "@aburi/types"

/** A Symbol's change since the base, with what the diff report says about it. */
export interface ServedChange {
  readonly change: SymbolChange
  readonly projection: SymbolChangeProjection
}

/** A place in a file, its line and column counted from 1 as the IR counts them. */
export interface SourcePosition {
  readonly line: number
  readonly column: number
}

/** Where a Symbol is called from: the caller and each line of its body that makes the call. */
export interface CallSites {
  readonly symbol: IRSymbol
  readonly lines: readonly number[]
}

/** The IR of the working tree, with its comparison to the base, indexed for the questions an editor asks. */
export class ServedDocument {
  readonly #byFile = new Map<string, IRSymbol[]>()
  readonly #byId = new Map<string, IRSymbol>()
  readonly #callers = new Map<string, Map<IRSymbol, number[]>>()
  readonly #changes = new Map<string, ServedChange>()
  readonly #slices = new Map<string, SliceRecord>()
  #sliceTitles: ReadonlyMap<SliceId, string> | null = null

  constructor(
    readonly ir: IR,
    readonly diff: DiffResult | null,
    changedSource?: ChangedSourceOf,
  ) {
    for (const symbol of ir.symbols) {
      this.#byId.set(symbol.id, symbol)
      const inFile = this.#byFile.get(symbol.source.file)
      if (inFile === undefined) this.#byFile.set(symbol.source.file, [symbol])
      else inFile.push(symbol)
    }
    for (const caller of ir.symbols) {
      for (const call of caller.calls) {
        if (call.resolved === null) continue
        let sites = this.#callers.get(call.resolved)
        if (sites === undefined) {
          sites = new Map()
          this.#callers.set(call.resolved, sites)
        }
        const lines = sites.get(caller)
        if (lines === undefined) sites.set(caller, [call.line])
        else if (!lines.includes(call.line)) lines.push(call.line)
      }
    }
    if (diff === null) return
    const projections = projectSymbolChanges(diff.symbols, changedSource)
    for (const [index, change] of diff.symbols.entries()) {
      const head = headSymbolOf(change)
      const projection = projections[index]
      if (head !== null && projection !== undefined) {
        this.#changes.set(head.id, { change, projection })
      }
    }
    for (const slice of diff.slices ?? []) {
      for (const member of slice.members) this.#slices.set(member, slice)
    }
  }

  /** Every Symbol `file` declares, in the IR's order. */
  symbolsIn(file: string): readonly IRSymbol[] {
    return this.#byFile.get(file) ?? []
  }

  /**
   * The innermost Symbol of `file` whose lines hold `at`; null when none does. Of those that start
   * or end on the line itself, which it cannot tell apart, the one nearest by the columns the IR
   * records: a class written on one line, a member of it, or a method that ends where another starts.
   */
  symbolAt(file: string, at: SourcePosition): IRSymbol | null {
    const onLine = this.symbolsIn(file).filter(
      ({ source }) => source.startLine <= at.line && at.line <= source.endLine,
    )
    const [first, ...others] = onLine
    if (first === undefined) return null
    const innermost = others.reduce((found, next) => (isInside(next, found) ? next : found), first)
    return onLine
      .filter(({ source }) => source.startLine === at.line || source.endLine === at.line)
      .reduce((found, symbol) => {
        const farther = columnsAway(symbol, at) - columnsAway(found, at)
        return farther < 0 || (farther === 0 && isInside(symbol, found)) ? symbol : found
      }, innermost)
  }

  byId(id: string): IRSymbol | undefined {
    return this.#byId.get(id)
  }

  /** The Symbols whose resolved calls reach `id`, in the IR's order. */
  callersOf(id: SymbolId): readonly CallSites[] {
    const sites = this.#callers.get(id)
    if (sites === undefined) return []
    return [...sites].map(([symbol, lines]) => ({ symbol, lines }))
  }

  /** The Symbols `symbol` calls, as call resolution bound them, each once, in call order. */
  calleesOf(symbol: IRSymbol): readonly CallSites[] {
    const sites = new Map<IRSymbol, number[]>()
    for (const call of symbol.calls) {
      const callee = call.resolved === null ? undefined : this.#byId.get(call.resolved)
      if (callee === undefined) continue
      const lines = sites.get(callee)
      if (lines === undefined) sites.set(callee, [call.line])
      else if (!lines.includes(call.line)) lines.push(call.line)
    }
    return [...sites].map(([callee, lines]) => ({ symbol: callee, lines }))
  }

  /** What changed in the Symbol `id` since the base; undefined when it did not, or nothing was compared. */
  changeOf(id: string): ServedChange | undefined {
    return this.#changes.get(id)
  }

  /** Every change since the base that the working tree still holds a Symbol for. */
  changes(): readonly (ServedChange & { readonly symbol: IRSymbol })[] {
    return [...this.#changes].flatMap(([id, change]) => {
      const symbol = this.#byId.get(id)
      return symbol === undefined ? [] : [{ ...change, symbol }]
    })
  }

  /** The Slice the diff placed the Symbol `id` in. */
  sliceOf(id: string): SliceRecord | undefined {
    return this.#slices.get(id)
  }

  /** The heading the diff report writes for the Slice `id`; undefined where it writes none. */
  sliceTitle(id: SliceId): string | undefined {
    if (this.diff === null) return undefined
    // Named on the first hover that asks: naming walks the working tree's call graph.
    this.#sliceTitles ??= projectSliceTitles(this.diff, { head: this.ir })
    return this.#sliceTitles.get(id)
  }
}

/**
 * How far `at` is from `symbol`, whose lines hold it, as far as the IR records columns: 0 inside it
 * and right after its last character, where a caret still is at the Symbol.
 */
function columnsAway({ source }: IRSymbol, at: SourcePosition): number {
  const { startColumn = null, endColumn = null } = source
  const before = at.line === source.startLine && startColumn !== null ? startColumn - at.column : 0
  const after = at.line === source.endLine && endColumn !== null ? at.column - endColumn : 0
  return Math.max(before, after, 0)
}

/**
 * Whether `candidate` is the inner of two Symbols around one place: a method spans fewer lines than
 * its class, and of two with the same span the later starts inside. On a line that holds both whole,
 * without columns, only a member's name says whose it is.
 */
function isInside(candidate: IRSymbol, current: IRSymbol): boolean {
  const span = ({ source }: IRSymbol) => source.endLine - source.startLine
  const spanned = span(candidate) - span(current)
  if (spanned !== 0) return spanned < 0
  const started = candidate.source.startLine - current.source.startLine
  if (started !== 0) return started > 0
  const { startColumn: candidateColumn = null } = candidate.source
  const { startColumn: currentColumn = null } = current.source
  if (candidateColumn !== null && currentColumn !== null && candidateColumn !== currentColumn) {
    return candidateColumn > currentColumn
  }
  return isMemberOf(candidate, current)
}

function isMemberOf(member: IRSymbol, owner: IRSymbol): boolean {
  return ["::", "."].some((separator) => member.id.startsWith(`${owner.id}${separator}`))
}
