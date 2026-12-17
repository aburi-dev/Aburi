import type { GraphEffect, GraphSymbol } from "../model"

/** One step of the way a Symbol reaches an effect. */
export interface TraceStep {
  readonly id: string
  /** The Symbol, where its chunk holds it. */
  readonly symbol: GraphSymbol | null
  /** Its entry for the effect; null where it records none. */
  readonly effect: GraphEffect | null
  /** The callees it reaches the effect through. */
  readonly via: readonly TraceStep[]
  /** The step was taken earlier in the trace, and is not followed again. */
  readonly repeated: boolean
  /** The trace had followed `TRACE_LIMIT` Symbols already, and follows this one no further. */
  readonly cut: boolean
}

/** The most Symbols one trace follows; a step past them is cut. */
export const TRACE_LIMIT = 200

/**
 * How `start` reaches the effect `{ id, target }`: each callee its entry names through `via`, then
 * each of theirs, down to the Symbols that perform it. A Symbol is followed once; a cycle, which
 * propagation inside a strongly connected set of Symbols records, ends at the Symbol it returns to.
 */
export async function traceEffect(
  start: GraphSymbol,
  effect: { readonly id: string; readonly target: string },
  load: (id: string) => Promise<GraphSymbol | null>,
): Promise<TraceStep> {
  const followed = new Set<string>()
  const entryOf = (symbol: GraphSymbol | null) =>
    symbol?.effects.find(({ id, target }) => id === effect.id && target === effect.target) ?? null
  const step = async (id: string, symbol: GraphSymbol | null): Promise<TraceStep> => {
    const entry = entryOf(symbol)
    if (followed.has(id)) return { id, symbol, effect: entry, via: [], repeated: true, cut: false }
    if (followed.size >= TRACE_LIMIT) {
      return { id, symbol, effect: entry, via: [], repeated: false, cut: true }
    }
    followed.add(id)
    const via: TraceStep[] = []
    for (const callee of entry?.via ?? []) via.push(await step(callee, await load(callee)))
    return { id, symbol, effect: entry, via, repeated: false, cut: false }
  }
  return step(start.id, start)
}
