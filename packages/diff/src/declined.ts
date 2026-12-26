import type { DeclinedCall, DeclinedCallsDelta, IR, RelativePath, SymbolId } from "@aburi/types"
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
    added: comparable(beyondCounts(now, was, keyOf), head, "base", sides),
    removed: comparable(beyondCounts(was, now, keyOf), base, "head", sides),
  }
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
