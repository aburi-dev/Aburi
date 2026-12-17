import {
  projectSliceTitles,
  projectSymbolChanges,
  type SymbolChangeProjection,
} from "@aburi/markdown-projection"
import type {
  DiffResult,
  IR,
  Symbol as IRSymbol,
  SliceId,
  SliceRecord,
  SymbolChange,
  SymbolId,
} from "@aburi/types"

/** A Symbol's change since the base, with what the diff report says about it. */
export interface ServedChange {
  readonly change: SymbolChange
  readonly projection: SymbolChangeProjection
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
    const projections = projectSymbolChanges(diff.symbols)
    for (const [index, change] of diff.symbols.entries()) {
      const head = headSymbolOf(change)
      const projection = projections[index]
      if (head !== null && projection !== undefined) {
        this.#changes.set(head.id, { change, projection })
      }
    }
    for (const slice of diff.slices) {
      for (const member of slice.members) this.#slices.set(member, slice)
    }
  }

  /** Every Symbol `file` declares, in the IR's order. */
  symbolsIn(file: string): readonly IRSymbol[] {
    return this.#byFile.get(file) ?? []
  }

  /** The innermost Symbol of `file` whose lines hold the 1-based `line`; null when none does. */
  symbolAt(file: string, line: number): IRSymbol | null {
    let found: IRSymbol | null = null
    for (const symbol of this.symbolsIn(file)) {
      const { startLine, endLine } = symbol.source
      if (line < startLine || line > endLine) continue
      if (found === null || isInside(symbol, found)) found = symbol
    }
    return found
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

/** The working tree's side of a change: null for one it no longer holds. */
function headSymbolOf(change: SymbolChange): IRSymbol | null {
  switch (change.status) {
    case "added":
      return change.symbol
    case "changed":
    case "moved":
    case "moved+changed":
    case "dropped-toggled":
      return change.after
    case "removed":
      return null
    case "unknown":
      return change.absentFrom === "head" ? null : change.symbol
  }
}

/** A method spans fewer lines than its class; of two with the same span, the later starts inside. */
function isInside(candidate: IRSymbol, current: IRSymbol): boolean {
  const span = (symbol: IRSymbol) => symbol.source.endLine - symbol.source.startLine
  const difference = span(candidate) - span(current)
  if (difference !== 0) return difference < 0
  return candidate.source.startLine > current.source.startLine
}
