import type {
  DeclinedCall,
  DeclinedCallChange,
  DeclinedCallsDelta,
  IR,
  RelativePath,
  SymbolId,
} from "@aburi/types"
import { type AbsentSide, type LossSides, lostCounterpart } from "./components"
import type { HeadIds } from "./delta"
import { beyondCounts } from "./sequence"

/**
 * The calls an effect plugin declined on one side and not on the other. One in a file the other
 * side's scan skipped is on neither list: that side may hold it too.
 */
export function diffDeclinedCalls(
  base: IR,
  head: IR,
  sides: LossSides,
  headIds: HeadIds,
): DeclinedCallsDelta {
  const headIdOf = (id: string): string => headIds.get(id as SymbolId) ?? id
  const keyOf = ({ plugin, symbolId, target, reason }: DeclinedCall): string =>
    JSON.stringify([plugin, headIdOf(symbolId), target, reason])
  const was = base.stats.declinedCalls ?? []
  const now = head.stats.declinedCalls ?? []
  return {
    added: beyond(comparable(now, head, "base", sides), was, keyOf),
    removed: beyond(comparable(was, base, "head", sides), now, keyOf),
  }
}

/**
 * What `side` holds more of than `other`. Two calls of one key read alike in the IR whatever they
 * are handed, so where `other` holds one too, nothing says which of them is the one it lacks.
 */
function beyond(
  side: readonly DeclinedCall[],
  other: readonly DeclinedCall[],
  keyOf: (call: DeclinedCall) => string,
): DeclinedCallChange[] {
  const inOther = new Set(other.map(keyOf))
  const linesOf = new Map<string, Set<number>>()
  for (const call of side) {
    const key = keyOf(call)
    linesOf.set(key, (linesOf.get(key) ?? new Set()).add(call.line))
  }
  return beyondCounts(side, other, keyOf).map((call) => {
    const key = keyOf(call)
    const lines = [...(linesOf.get(key) ?? [])].sort((a, b) => a - b)
    return inOther.has(key) && lines.length > 1 ? { call, amongLines: lines } : { call }
  })
}

function comparable(
  declined: readonly DeclinedCall[],
  { symbols }: IR,
  absentFrom: AbsentSide,
  sides: LossSides,
): DeclinedCall[] {
  if (declined.length === 0) return []
  const files = new Map<string, RelativePath>(symbols.map(({ id, source }) => [id, source.file]))
  return declined.filter(({ symbolId }) => {
    const file = files.get(symbolId)
    return file === undefined || lostCounterpart(file, absentFrom, sides) === undefined
  })
}
